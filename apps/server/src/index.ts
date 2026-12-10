import dotenv from 'dotenv';
dotenv.config();

import http from 'http';
import fs from 'fs';
import path from 'path';
import express, { Request, Response } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import { createClient } from '@supabase/supabase-js';
import cors from 'cors';
import { v2 as cloudinary } from 'cloudinary';
import type { ApiResponse, MenuItem, User, UserRole, Order, OrderStatus, StatusHistoryEntry, SalesStatistics, SalesChartDataPoint, SalesAnalytics, AdminNotification, DailyMenu, DailyMenuItemOverride, PaymentTransaction, CustomerRecord, BusinessSettings, ProductTopping, ProductReview } from '@best-cream/shared';

const supabase = createClient(
  process.env.SUPABASE_URL || '',
  process.env.SUPABASE_SECRET_KEY || ''
);

// Configure Cloudinary from CLOUDINARY_URL or explicit keys
const rawCloudinaryUrl = process.env.CLOUDINARY_URL || '';
const uriMatch = rawCloudinaryUrl.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);

if (uriMatch && !uriMatch[1].includes('<') && !uriMatch[2].includes('<')) {
  cloudinary.config({
    cloud_name: uriMatch[3],
    api_key: uriMatch[1],
    api_secret: uriMatch[2],
    secure: true,
  });
  console.log(`☁️ Cloudinary configured with live credentials for cloud "${uriMatch[3]}"`);
} else if (process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'dauivea1l',
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  console.log('☁️ Cloudinary configured via explicit API key & secret');
} else {
  const cloudNameMatch = rawCloudinaryUrl.match(/@([^@/]+)$/);
  const defaultCloudName = cloudNameMatch ? cloudNameMatch[1] : (process.env.CLOUDINARY_CLOUD_NAME || 'dauivea1l');
  cloudinary.config({
    cloud_name: defaultCloudName,
    secure: true,
  });
  console.log(`☁️ Cloudinary cloud initialized: ${defaultCloudName} (Note: Provide API Key & Secret in .env for live cloud uploads)`);
}

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
  },
  transports: ['polling', 'websocket'],
  pingTimeout: 60_000,
  pingInterval: 25_000,
});
const PORT = process.env.PORT || 5000;

// ─── Known static session tokens (for pre-auth default accounts) ──────────────
const STATIC_TOKENS = new Set([
  'bestcream-admin-session-token',
  'bestcream-sales-session-token',
  'bestcream-demo-session-token',
  'bestcream-session-token',
]);

// ─── Socket.IO Auth Middleware ─────────────────────────────────────────────────
// Every client must supply a valid token in socket.handshake.auth.token.
// Accepts: Supabase JWTs, static session tokens, or unauthenticated public access.
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token as string | undefined;

  // Allow unauthenticated connections for read-only public events (menus, settings)
  // but tag the socket so we can filter sensitive rooms later.
  if (!token) {
    socket.data.role = 'guest';
    socket.data.userId = null;
    return next();
  }

  // 1. Static session tokens (default staff / demo accounts)
  if (STATIC_TOKENS.has(token)) {
    if (token === 'bestcream-admin-session-token') {
      socket.data.role = 'admin';
      socket.data.userId = 'admin-1';
    } else if (token === 'bestcream-sales-session-token') {
      socket.data.role = 'sales';
      socket.data.userId = 'sales-1';
    } else {
      socket.data.role = 'customer';
      socket.data.userId = 'demo';
    }
    return next();
  }

  // 2. Supabase JWT — verify via getUser (fastest way, no secret needed)
  try {
    const { data: { user }, error } = await supabase.auth.getUser(token);
    if (!error && user) {
      const { role } = await getUserProfileAndRole(user);
      socket.data.role = role;
      socket.data.userId = user.id;
      socket.data.email = user.email;
      return next();
    }
  } catch {
    // Supabase unreachable — fall through to rejection
  }

  // 3. Reject invalid tokens
  console.warn(`🔌 Socket auth rejected (invalid token) from ${socket.handshake.address}`);
  return next(new Error('Authentication failed: invalid or expired token.'));
});

io.on('connection', (socket) => {
  const role = socket.data.role ?? 'guest';
  const userId = socket.data.userId ?? 'unknown';
  const email = typeof socket.data.email === 'string' ? socket.data.email.toLowerCase().trim() : '';
  console.log(`🔌 Socket connected [${role}] userId=${userId} id=${socket.id}`);

  // Join role-based rooms for targeted broadcasts
  socket.join('public');
  if (role === 'admin') socket.join('admin');
  if (role === 'sales') socket.join('sales');
  if (role === 'staff') socket.join('staff');
  if (role === 'customer' && userId) socket.join(`customer:${userId}`);
  if (role === 'customer' && email) socket.join(`customer:${email}`);

  socket.on('disconnect', (reason) => {
    console.log(`🔌 Socket disconnected [${role}] id=${socket.id} reason=${reason}`);
  });
});

// Scoped Socket.IO broadcast helpers (never leak all customers' orders to public/customer rooms)
const emitStaffOrdersUpdated = (allOrders: Order[]) => {
  io.to('admin').to('sales').to('staff').emit('orders:updated', allOrders);
};

const emitScopedOrderEvent = (event: 'order:created' | 'order:status_updated', order: Order) => {
  io.to('admin').to('sales').to('staff').emit(event, order);
  if (order.customerEmail) {
    io.to(`customer:${order.customerEmail.toLowerCase().trim()}`).emit(event, order);
  }
  if (event === 'order:status_updated') {
    io.to('customer:demo').emit(event, order);
  }
};

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// ─── Live Stores (populated from disk cache + Supabase & runtime transactions) ──
const menuItems: MenuItem[] = [];
const users: User[] = [];
const liveToppings: ProductTopping[] = [];
const liveFavorites = new Map<string, Set<string>>();
const liveReviews: ProductReview[] = [];
const dailyMenus: DailyMenu[] = [];

const dirtyMenuItemIds = new Set<string>();
const deletedMenuItemIds = new Set<string>();
const dirtyDailyMenuIds = new Set<string>();
const deletedDailyMenuIds = new Set<string>();

function getCatalogStorePath(): string | null {
  if (process.env.BEST_CREAM_STORE_PATH) {
    return path.resolve(process.env.BEST_CREAM_STORE_PATH);
  }
  if (process.env.NODE_ENV === 'test') return null;
  return path.resolve(__dirname, '../data/catalog-store.json');
}

function persistCatalogStore(): void {
  const storePath = getCatalogStorePath();
  if (!storePath) return;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const payload = JSON.stringify(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        menuItems,
        dailyMenus,
        dirtyMenuItemIds: Array.from(dirtyMenuItemIds),
        deletedMenuItemIds: Array.from(deletedMenuItemIds),
        dirtyDailyMenuIds: Array.from(dirtyDailyMenuIds),
        deletedDailyMenuIds: Array.from(deletedDailyMenuIds),
      },
      null,
      2
    );
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, storePath);
  } catch (err: any) {
    console.warn('[Persistence] Failed writing catalog store:', err?.message || err);
  }
}

function loadCatalogStore(): void {
  const storePath = getCatalogStorePath();
  if (!storePath || !fs.existsSync(storePath)) return;
  try {
    const raw = fs.readFileSync(storePath, 'utf8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.menuItems)) {
      menuItems.splice(0, menuItems.length, ...parsed.menuItems);
    }
    if (Array.isArray(parsed.dailyMenus)) {
      dailyMenus.splice(0, dailyMenus.length, ...parsed.dailyMenus);
    }
    dirtyMenuItemIds.clear();
    if (Array.isArray(parsed.dirtyMenuItemIds)) {
      parsed.dirtyMenuItemIds.forEach((id: unknown) => typeof id === 'string' && dirtyMenuItemIds.add(id));
    }
    deletedMenuItemIds.clear();
    if (Array.isArray(parsed.deletedMenuItemIds)) {
      parsed.deletedMenuItemIds.forEach((id: unknown) => typeof id === 'string' && deletedMenuItemIds.add(id));
    }
    dirtyDailyMenuIds.clear();
    if (Array.isArray(parsed.dirtyDailyMenuIds)) {
      parsed.dirtyDailyMenuIds.forEach((id: unknown) => typeof id === 'string' && dirtyDailyMenuIds.add(id));
    }
    deletedDailyMenuIds.clear();
    if (Array.isArray(parsed.deletedDailyMenuIds)) {
      parsed.deletedDailyMenuIds.forEach((id: unknown) => typeof id === 'string' && deletedDailyMenuIds.add(id));
    }
  } catch (err: any) {
    console.warn('[Persistence] Failed loading catalog store:', err?.message || err);
  }
}

loadCatalogStore();

interface UserProfileData {
  email: string;
  name?: string;
  phone?: string;
  avatarUrl?: string;
}

const userProfiles = new Map<string, UserProfileData>();
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const orders: Order[] = [];
const notifications: AdminNotification[] = [];

const mapSupabaseMenuItem = (row: any): MenuItem => ({
  id: String(row.id),
  name: row.name,
  category: row.category,
  flavor: row.flavor || row.name,
  description: row.description || undefined,
  price: Number(row.price),
  originalPrice:
    row.original_price !== null && row.original_price !== undefined
      ? Number(row.original_price)
      : undefined,
  discountPercent:
    row.discount_percent !== null && row.discount_percent !== undefined
      ? Number(row.discount_percent)
      : undefined,
  inStock: row.in_stock ?? true,
  rating: row.rating !== undefined && row.rating !== null ? Number(row.rating) : 5.0,
  imageUrl: row.image_url || undefined,
  isSpecialOffer: row.is_special_offer ?? false,
  offerTag: row.offer_tag || undefined,
  isActive: row.is_active ?? true,
  isArchived: row.is_archived ?? false,
});

const upsertMenuItemToSupabase = async (item: MenuItem): Promise<boolean> => {
  const corePayload = {
    id: item.id,
    name: item.name,
    category: item.category,
    flavor: item.flavor,
    description: item.description ?? null,
    price: item.price,
    in_stock: item.inStock,
    rating: item.rating ?? 5.0,
    image_url: item.imageUrl ?? null,
    is_special_offer: item.isSpecialOffer ?? false,
    offer_tag: item.offerTag ?? null,
  };
  const midPayload = {
    ...corePayload,
    is_active: item.isActive ?? true,
    is_archived: item.isArchived ?? false,
  };
  const fullPayload = {
    ...midPayload,
    original_price: item.originalPrice ?? null,
    discount_percent: item.discountPercent ?? null,
  };

  let persisted = false;
  try {
    let { error } = await supabase.from('menu_items').upsert(fullPayload);
    if (error && /column|schema cache/i.test(error.message || '')) {
      ({ error } = await supabase.from('menu_items').upsert(midPayload));
    }
    if (error && /column|schema cache/i.test(error.message || '')) {
      ({ error } = await supabase.from('menu_items').upsert(corePayload));
    }
    if (!error) {
      persisted = true;
    } else {
      console.warn(`[Persistence] Supabase menu_items upsert warning (${item.id}):`, error.message);
    }
  } catch (err: any) {
    console.warn(`[Persistence] Supabase menu_items upsert error (${item.id}):`, err?.message || err);
  }

  if (persisted) {
    dirtyMenuItemIds.delete(item.id);
    deletedMenuItemIds.delete(item.id);
  } else {
    dirtyMenuItemIds.add(item.id);
    deletedMenuItemIds.delete(item.id);
  }
  persistCatalogStore();
  return persisted;
};

const deleteMenuItemFromSupabase = async (itemId: string): Promise<boolean> => {
  let deletedRemotely = false;
  try {
    const { error } = await supabase.from('menu_items').delete().eq('id', itemId);
    if (!error) {
      deletedRemotely = true;
    } else {
      console.warn(`[Persistence] Supabase menu_items delete warning (${itemId}):`, error.message);
    }
  } catch (err: any) {
    console.warn(`[Persistence] Supabase menu_items delete error (${itemId}):`, err?.message || err);
  }
  dirtyMenuItemIds.delete(itemId);
  if (deletedRemotely) deletedMenuItemIds.delete(itemId);
  else deletedMenuItemIds.add(itemId);
  persistCatalogStore();
  return deletedRemotely;
};

const syncMenuItemsFromSupabase = async (): Promise<void> => {
  // Replay pending local deletions & mutations first so Supabase catches up when back online
  for (const id of Array.from(deletedMenuItemIds)) {
    try {
      const { error } = await supabase.from('menu_items').delete().eq('id', id);
      if (!error) deletedMenuItemIds.delete(id);
    } catch {
      break;
    }
  }
  for (const id of Array.from(dirtyMenuItemIds)) {
    const localItem = menuItems.find((m) => m.id === id);
    if (localItem) {
      await upsertMenuItemToSupabase(localItem);
    } else {
      dirtyMenuItemIds.delete(id);
    }
  }

  try {
    const { data: supaMenu, error } = await supabase.from('menu_items').select('*');
    if (!error && Array.isArray(supaMenu)) {
      const mergedById = new Map<string, MenuItem>();
      for (const row of supaMenu) {
        const mapped = mapSupabaseMenuItem(row);
        if (!deletedMenuItemIds.has(mapped.id)) {
          mergedById.set(mapped.id, mapped);
        }
      }
      // Never lose unsynced local additions/updates when Supabase upsert failed or lagged
      for (const id of dirtyMenuItemIds) {
        const localItem = menuItems.find((m) => m.id === id);
        if (localItem) mergedById.set(localItem.id, localItem);
      }
      if (supaMenu.length > 0 || menuItems.length === 0 || dirtyMenuItemIds.size > 0) {
        menuItems.splice(0, menuItems.length, ...Array.from(mergedById.values()));
        persistCatalogStore();
      }
    }
  } catch {
    // Graceful offline/test fallback to runtime & disk menuItems
  }
};

const mapSupabaseOrder = (o: any): Order => ({
  id: String(o.id),
  items: typeof o.items === 'string' ? JSON.parse(o.items) : (o.items || []),
  totalAmount: Number(o.total_amount ?? o.totalAmount ?? 0),
  paymentMethod: o.payment_method ?? o.paymentMethod ?? 'mtn-momo',
  phoneNumber: o.phone_number ?? o.phoneNumber ?? '',
  customerName: o.customer_name ?? o.customerName ?? 'Customer',
  customerEmail: o.customer_email ?? o.customerEmail,
  paymentStatus: o.payment_status ?? o.paymentStatus ?? 'paid',
  status: o.status || 'pending',
  statusHistory: o.status_history ?? o.statusHistory,
  cancelReason: o.cancel_reason ?? o.cancelReason,
  createdAt: o.created_at ?? o.createdAt ?? new Date().toISOString(),
  deliveryAddress: o.delivery_address ?? o.deliveryAddress,
  deliveryFee: o.delivery_fee ?? o.deliveryFee,
  distanceKm: o.distance_km ?? o.distanceKm,
  latitude: o.latitude,
  longitude: o.longitude,
  orderType: o.order_type ?? o.orderType,
  preferredTime: o.preferred_time ?? o.preferredTime,
  orderInstructions: o.order_instructions ?? o.orderInstructions,
});

const fetchLiveOrders = async (): Promise<Order[]> => {
  try {
    const { data: supaOrders, error } = await supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && Array.isArray(supaOrders)) {
      const mapped = supaOrders.map(mapSupabaseOrder);
      const orderMap = new Map<string, Order>();
      mapped.forEach((o) => orderMap.set(o.id, o));
      orders.forEach((o) => {
        if (!orderMap.has(o.id)) orderMap.set(o.id, o);
      });
      const result = Array.from(orderMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      orders.splice(0, orders.length, ...result);
      return result;
    }
  } catch {
    // Graceful offline/test fallback
  }
  return [...orders];
};

app.get('/api/health', (_req: Request, res: Response<ApiResponse<{ status: string; esm: boolean }>>) => {
  res.json({
    success: true,
    data: {
      status: 'Server is running smoothly',
      esm: true,
    },
    timestamp: new Date().toISOString(),
  });
});

// ─── Helper: retrieve user profile & role from profiles table, with metadata and email fallback
const formatNameFromEmail = (email: string): string => {
  const local = email.split('@')[0] || '';
  const parts = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return parts.join(' ') || 'Customer';
};

async function getUserProfileAndRole(user: { id: string; email?: string; user_metadata?: Record<string, any>; app_metadata?: Record<string, any> }): Promise<{ role: UserRole; name: string }> {
  let role: UserRole = 'customer';
  let name =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    user.user_metadata?.display_name ||
    '';
  const email = (user.email || '').toLowerCase().trim();

  try {
    let { data: profile } = await supabase
      .from('profiles')
      .select('role, full_name')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile && email) {
      const byEmail = await supabase
        .from('profiles')
        .select('role, full_name')
        .eq('email', email)
        .maybeSingle();
      profile = byEmail.data;
    }

    if (profile) {
      if (profile.role) role = profile.role as UserRole;
      if (profile.full_name) name = profile.full_name;
    }
  } catch {
    // Ignore schema cache or missing table error, fall back smoothly
  }

  // Fallback to in-memory cached profile name if Supabase profile row had none
  if (!name && email) {
    const cached = userProfiles.get(email);
    if (cached?.name && cached.name !== 'Valued Customer') {
      name = cached.name;
    }
  }

  // Fallback to app_metadata or user_metadata if role was not found in profiles
  if (role === 'customer') {
    if (user.app_metadata?.role) {
      role = user.app_metadata.role as UserRole;
    } else if (user.user_metadata?.role) {
      role = user.user_metadata.role as UserRole;
    } else if (email === 'admin@bestcream.com' || email === 'alex@bestcream.com' || email.includes('admin')) {
      role = 'admin';
    } else if (email === 'sales@bestcream.com' || email.includes('sales')) {
      role = 'sales';
    } else if (email === 'staff@bestcream.com') {
      role = 'staff';
    }
  }

  if (!name && email) {
    name = formatNameFromEmail(email);
  }

  return { role, name };
}

// ─── Access Control Middleware Helpers ────────────────────────────────────────
const getRequesterRole = async (req: Request): Promise<{ role: UserRole; userId?: string; email?: string }> => {
  const authHeader = req.headers.authorization;
  const adminKey = req.headers['x-admin-key'];

  if (adminKey === 'bestcream-admin-session-token' || authHeader === 'Bearer bestcream-admin-session-token') {
    return { role: 'admin', userId: 'admin-1', email: 'admin@bestcream.com' };
  }
  if (authHeader === 'Bearer bestcream-sales-session-token') {
    return { role: 'sales', userId: 'sales-1', email: 'sales@bestcream.com' };
  }
  if (authHeader === 'Bearer bestcream-staff-session-token') {
    return { role: 'staff', userId: 'staff-1', email: 'staff@bestcream.com' };
  }

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const { data: { user }, error } = await supabase.auth.getUser(token);
      if (!error && user) {
        const { role } = await getUserProfileAndRole(user);
        return { role, userId: user.id, email: user.email };
      }
    } catch {
      // ignore
    }
  }

  return { role: 'customer' };
};

const requireAdmin = async (req: Request, res: Response, next: () => void) => {
  const { role } = await getRequesterRole(req);
  if (role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access Denied: Only administrators can perform this action.',
      timestamp: new Date().toISOString(),
    });
  }
  next();
};

const requireSalesOrAdmin = async (req: Request, res: Response, next: () => void) => {
  const { role } = await getRequesterRole(req);
  if (role !== 'admin' && role !== 'sales') {
    return res.status(403).json({
      success: false,
      message: 'Access Denied: Sales or Administrator privileges required.',
      timestamp: new Date().toISOString(),
    });
  }
  next();
};

const requireStaffOrAbove = async (req: Request, res: Response, next: () => void) => {
  const { role } = await getRequesterRole(req);
  if (role !== 'admin' && role !== 'sales' && role !== 'staff') {
    return res.status(403).json({
      success: false,
      message: 'Access Denied: Staff, Sales, or Administrator privileges required.',
      timestamp: new Date().toISOString(),
    });
  }
  next();
};

app.get('/api/menu', async (_req: Request, res: Response<ApiResponse<MenuItem[]>>) => {
  await syncMenuItemsFromSupabase();
  res.json({
    success: true,
    data: menuItems,
    timestamp: new Date().toISOString(),
  });
});

// ─── Toppings Endpoints ───────────────────────────────────────────────────────
app.get('/api/toppings', async (_req: Request, res: Response) => {
  try {
    const { data: supaToppings, error } = await supabase.from('toppings').select('*');
    if (!error && Array.isArray(supaToppings)) {
      const mapped: ProductTopping[] = supaToppings.map((row: any) => ({
        id: String(row.id),
        name: row.name,
        tag: row.tag || '',
        emoji: row.emoji || '🍓',
        price: Number(row.price || 0),
        inStock: row.in_stock ?? true,
      }));
      liveToppings.splice(0, liveToppings.length, ...mapped);
    }
  } catch {
    // Graceful offline/test fallback
  }
  res.json({
    success: true,
    data: liveToppings,
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/admin/toppings', requireAdmin, async (req: Request, res: Response) => {
  const { id, name, tag, emoji, price, inStock } = req.body || {};
  if (!name || price === undefined) {
    return res.status(400).json({
      success: false,
      message: 'Topping name and price are required',
      timestamp: new Date().toISOString(),
    });
  }
  const newTopping: ProductTopping = {
    id: id ? String(id) : `top-${Date.now()}`,
    name: String(name).trim(),
    tag: tag ? String(tag).trim() : '',
    emoji: emoji || '🍓',
    price: Number(price),
    inStock: inStock !== undefined ? !!inStock : true,
  };
  const existingIdx = liveToppings.findIndex((t) => t.id === newTopping.id);
  if (existingIdx >= 0) {
    liveToppings[existingIdx] = newTopping;
  } else {
    liveToppings.push(newTopping);
  }
  try {
    await supabase.from('toppings').upsert({
      id: newTopping.id,
      name: newTopping.name,
      tag: newTopping.tag,
      emoji: newTopping.emoji,
      price: newTopping.price,
      in_stock: newTopping.inStock,
    });
  } catch {
    // Graceful fallback
  }
  res.json({
    success: true,
    data: newTopping,
    timestamp: new Date().toISOString(),
  });
});

app.patch('/api/toppings/:id/toggle', requireSalesOrAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const topping = liveToppings.find((t) => t.id === id);
  if (!topping) {
    return res.status(404).json({
      success: false,
      message: 'Topping not found',
      timestamp: new Date().toISOString(),
    });
  }
  topping.inStock = !topping.inStock;
  try {
    await supabase.from('toppings').upsert({
      id: topping.id,
      name: topping.name,
      tag: topping.tag,
      emoji: topping.emoji,
      price: topping.price,
      in_stock: topping.inStock,
    });
  } catch {
    // Graceful fallback
  }
  res.json({
    success: true,
    data: topping,
    message: `Topping ${topping.name} marked as ${topping.inStock ? 'In Stock' : 'Sold Out'}`,
    timestamp: new Date().toISOString(),
  });
});

// ─── Favorites Endpoints ──────────────────────────────────────────────────────
app.get('/api/favorites', async (req: Request, res: Response) => {
  const userEmail = (req.query.userEmail as string || 'customer@bestcream.com').toLowerCase().trim();
  const set = liveFavorites.get(userEmail) || new Set<string>();
  try {
    const { data: supaFavs, error } = await supabase
      .from('favorites')
      .select('product_id')
      .eq('user_email', userEmail);
    if (!error && supaFavs) {
      supaFavs.forEach((f: any) => set.add(String(f.product_id)));
      liveFavorites.set(userEmail, set);
    }
  } catch {
    // Graceful fallback to in-memory liveFavorites
  }
  const list = Array.from(set);
  res.json({
    success: true,
    data: list,
    favorites: list,
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/favorites/toggle', async (req: Request, res: Response) => {
  const { userEmail, productId } = req.body || {};
  if (!productId) {
    return res.status(400).json({ success: false, message: 'productId is required' });
  }
  const cleanEmail = (userEmail || 'customer@bestcream.com').toLowerCase().trim();
  const pid = String(productId);
  let set = liveFavorites.get(cleanEmail);
  if (!set) {
    set = new Set<string>();
    liveFavorites.set(cleanEmail, set);
  }

  let isFavorite = false;
  if (set.has(pid)) {
    set.delete(pid);
    isFavorite = false;
    try {
      await supabase.from('favorites').delete().eq('user_email', cleanEmail).eq('product_id', pid);
    } catch { }
  } else {
    set.add(pid);
    isFavorite = true;
    try {
      await supabase.from('favorites').upsert({ user_email: cleanEmail, product_id: pid });
    } catch { }
  }

  const list = Array.from(set);
  res.json({
    success: true,
    isFavorite,
    data: list,
    favorites: list,
    message: isFavorite ? 'Added to favorites' : 'Removed from favorites',
    timestamp: new Date().toISOString(),
  });
});

// ─── Product Reviews Endpoints ────────────────────────────────────────────────
const recalcProductRating = (productId: string) => {
  const productReviews = liveReviews.filter((r) => r.productId === productId);
  const avg = productReviews.length
    ? Number((productReviews.reduce((sum, r) => sum + r.rating, 0) / productReviews.length).toFixed(1))
    : 5.0;
  const menuItem = menuItems.find((m) => m.id === productId);
  if (menuItem && productReviews.length > 0) {
    menuItem.rating = avg;
  }
  return { productReviews, avg };
};

app.get('/api/reviews', async (_req: Request, res: Response) => {
  try {
    const { data: supaReviews, error } = await supabase
      .from('product_reviews')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && supaReviews && supaReviews.length > 0) {
      supaReviews.forEach((row: any) => {
        if (!liveReviews.some((r) => r.id === row.id)) {
          liveReviews.push({
            id: row.id,
            productId: String(row.product_id),
            userName: row.user_name,
            rating: Number(row.rating),
            comment: row.comment,
            createdAt: row.created_at,
          });
        }
      });
    }
  } catch {
    // Graceful fallback to in-memory reviews
  }

  const enriched = liveReviews.map((rev) => {
    const prod = menuItems.find((m) => m.id === rev.productId);
    return {
      ...rev,
      productName: prod?.name || `Product #${rev.productId}`,
    };
  });
  res.json({
    success: true,
    data: enriched,
    timestamp: new Date().toISOString(),
  });
});

app.delete('/api/reviews/:id', requireAdmin, async (req: Request, res: Response) => {
  const reviewId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const idx = liveReviews.findIndex((r) => r.id === reviewId);
  if (idx === -1) {
    return res.status(404).json({
      success: false,
      message: 'Review not found',
      timestamp: new Date().toISOString(),
    });
  }
  const removed = liveReviews.splice(idx, 1)[0];
  try {
    await supabase.from('product_reviews').delete().eq('id', reviewId);
  } catch { }
  recalcProductRating(removed.productId);
  res.json({
    success: true,
    data: { id: removed.id },
    message: 'Review deleted',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/products/:id/reviews', async (req: Request, res: Response) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  try {
    const { data: supaReviews, error } = await supabase
      .from('product_reviews')
      .select('*')
      .eq('product_id', String(id))
      .order('created_at', { ascending: false });
    if (!error && supaReviews && supaReviews.length > 0) {
      supaReviews.forEach((row: any) => {
        if (!liveReviews.some((r) => r.id === row.id)) {
          liveReviews.push({
            id: row.id,
            productId: String(row.product_id),
            userName: row.user_name,
            rating: Number(row.rating),
            comment: row.comment,
            createdAt: row.created_at,
          });
        }
      });
    }
  } catch {
    // Graceful fallback
  }

  const { productReviews, avg } = recalcProductRating(String(id));

  res.json({
    success: true,
    data: {
      productId: id,
      reviews: productReviews,
      totalReviews: productReviews.length,
      averageRating: avg,
    },
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/products/:id/reviews', async (req: Request, res: Response) => {
  const { id } = req.params;
  const { userName, rating, comment } = req.body || {};

  if (!rating || !comment || !String(comment).trim()) {
    return res.status(400).json({
      success: false,
      message: 'Rating and review comment are required.',
      timestamp: new Date().toISOString(),
    });
  }

  const numRating = Math.min(5, Math.max(1, Number(rating) || 5));
  const newReview: ProductReview = {
    id: `rev-${Date.now()}`,
    productId: String(id),
    userName: userName ? String(userName).trim() : 'Verified Customer',
    rating: numRating,
    comment: String(comment).trim(),
    createdAt: new Date().toISOString(),
  };

  liveReviews.unshift(newReview);

  try {
    await supabase.from('product_reviews').insert({
      id: newReview.id,
      product_id: newReview.productId,
      user_name: newReview.userName,
      rating: newReview.rating,
      comment: newReview.comment,
      created_at: newReview.createdAt,
    });
  } catch {
    // Graceful fallback
  }

  // Recalculate average and update menu item rating
  const productReviews = liveReviews.filter((r) => r.productId === String(id));
  const avg = Number((productReviews.reduce((sum, r) => sum + r.rating, 0) / productReviews.length).toFixed(1));
  const menuItem = menuItems.find((m) => m.id === String(id));
  if (menuItem) {
    menuItem.rating = avg;
  }

  res.json({
    success: true,
    data: newReview,
    averageRating: avg,
    totalReviews: productReviews.length,
    message: 'Thank you for your review! It has been posted in real time.',
    timestamp: new Date().toISOString(),
  });
});

// ─── Customer Profile Endpoints ───────────────────────────────────────────────
// GET /api/profile?email=...
app.get('/api/profile', async (req: Request, res: Response) => {
  let email = (req.query.email as string || '').toLowerCase().trim();
  let authName: string | undefined;

  // 0. If Bearer token is supplied, resolve authenticated user's identity & name
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const STATIC_TOKENS = new Set([
      'bestcream-admin-session-token',
      'bestcream-sales-session-token',
      'bestcream-staff-session-token',
      'bestcream-demo-session-token',
      'bestcream-session-token',
    ]);
    if (token && !STATIC_TOKENS.has(token)) {
      try {
        const { data: { user }, error } = await supabase.auth.getUser(token);
        if (!error && user) {
          if (!email && user.email) {
            email = user.email.toLowerCase().trim();
          }
          const resolved = await getUserProfileAndRole(user);
          if (resolved.name && (!user.email || user.email.toLowerCase().trim() === email)) {
            authName = resolved.name;
          }
        }
      } catch {
        // Graceful fallback
      }
    }
  }

  if (!email) {
    return res.status(400).json({ success: false, message: 'Email query parameter or valid auth token required' });
  }

  // 1. Check in-memory profiles store
  let profile = userProfiles.get(email);

  // 2. Try Supabase profiles table
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('email, full_name, phone, avatar_url, role')
      .eq('email', email)
      .maybeSingle();

    if (!error && data) {
      profile = {
        email: data.email,
        name: data.full_name || authName || profile?.name,
        phone: data.phone || profile?.phone,
        avatarUrl: data.avatar_url || profile?.avatarUrl,
      };
      userProfiles.set(email, profile);
    }
  } catch (_) { }

  // 3. Fallback to auth metadata / users list / formatted email name
  const matchedUser = users.find((u) => u.email.toLowerCase() === email);
  const resolvedName =
    (profile?.name && profile.name !== 'Valued Customer' ? profile.name : undefined) ||
    authName ||
    matchedUser?.name ||
    formatNameFromEmail(email) ||
    'Valued Customer';

  profile = {
    email,
    name: resolvedName,
    phone: profile?.phone || matchedUser?.phone || '+237 600 000 000',
    avatarUrl: profile?.avatarUrl || matchedUser?.avatarUrl,
  };
  userProfiles.set(email, profile);

  return res.json({
    success: true,
    data: profile,
    timestamp: new Date().toISOString(),
  });
});

// POST /api/profile/upload-avatar
app.post('/api/profile/upload-avatar', async (req: Request, res: Response) => {
  try {
    const { email, image, base64, avatarUrl } = req.body || {};
    const cleanEmail = (email || '').toLowerCase().trim();
    if (!cleanEmail) {
      return res.status(400).json({ success: false, message: 'User email is required' });
    }

    let target = avatarUrl || image || base64;
    if (!target) {
      return res.status(400).json({ success: false, message: 'No avatar image data provided' });
    }

    if (typeof target === 'string' && !target.startsWith('data:') && !target.startsWith('http://') && !target.startsWith('https://')) {
      target = `data:image/jpeg;base64,${target}`;
    }

    let finalAvatarUrl = target;

    // Upload to Cloudinary if credentials are configured
    const cUrl = process.env.CLOUDINARY_URL || '';
    const hasLiveCredentials =
      (cUrl.startsWith('cloudinary://') &&
        !cUrl.includes('<your_api_key>') &&
        !cUrl.includes('<your_api_secret>')) ||
      !!(process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

    if (hasLiveCredentials) {
      try {
        const uploadResult = await cloudinary.uploader.upload(target, {
          folder: 'best-cream/avatars',
          resource_type: 'image',
          transformation: [{ width: 400, height: 400, crop: 'fill', gravity: 'face' }],
        });
        finalAvatarUrl = uploadResult.secure_url;
      } catch (err) {
        console.warn('Cloudinary avatar upload fallback:', err);
      }
    }

    // Persist in memory
    const existing: UserProfileData = userProfiles.get(cleanEmail) || { email: cleanEmail };
    existing.avatarUrl = finalAvatarUrl;
    userProfiles.set(cleanEmail, existing);

    // Also update users array if present
    const matchedUser = users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (matchedUser) {
      matchedUser.avatarUrl = finalAvatarUrl;
    }

    // Persist to Supabase profiles table
    try {
      await supabase
        .from('profiles')
        .update({ avatar_url: finalAvatarUrl, updated_at: new Date().toISOString() })
        .eq('email', cleanEmail);
    } catch (_) { }

    return res.json({
      success: true,
      data: { avatarUrl: finalAvatarUrl },
      message: 'Profile picture uploaded and saved successfully',
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to upload profile picture',
      timestamp: new Date().toISOString(),
    });
  }
});

// PUT /api/profile
app.put('/api/profile', async (req: Request, res: Response) => {
  const { email, name, phone, avatarUrl } = req.body || {};
  const cleanEmail = (email || '').toLowerCase().trim();
  if (!cleanEmail) {
    return res.status(400).json({ success: false, message: 'Email is required' });
  }

  const existing: UserProfileData = userProfiles.get(cleanEmail) || { email: cleanEmail };
  if (name !== undefined) existing.name = String(name).trim();
  if (phone !== undefined) existing.phone = String(phone).trim();
  if (avatarUrl !== undefined) existing.avatarUrl = avatarUrl;
  userProfiles.set(cleanEmail, existing);

  // Sync to Supabase
  try {
    await supabase.from('profiles').upsert({
      email: cleanEmail,
      full_name: existing.name,
      phone: existing.phone,
      avatar_url: existing.avatarUrl,
      updated_at: new Date().toISOString(),
    });
  } catch (_) { }

  return res.json({
    success: true,
    data: existing,
    message: 'Profile updated successfully',
    timestamp: new Date().toISOString(),
  });
});

// Create a new menu item (admin only)
app.post('/api/menu', requireAdmin, async (req: Request, res: Response<ApiResponse<MenuItem>>) => {
  const { name, category, flavor, description, price, originalPrice, discountPercent, imageUrl, rating, isSpecialOffer, offerTag, inStock, isActive, isArchived } = req.body;
  if (!name || !category || !flavor || price === undefined) {
    return res.status(400).json({
      success: false,
      data: null as unknown as MenuItem,
      message: 'Name, category, flavor and price are required',
      timestamp: new Date().toISOString(),
    });
  }
  const newItem: MenuItem = {
    id: `menu-${Date.now()}`,
    name: String(name).trim(),
    category,
    flavor: String(flavor).trim(),
    description: description ? String(description).trim() : undefined,
    price: Number(price),
    originalPrice:
      originalPrice !== undefined && originalPrice !== null && originalPrice !== ''
        ? Number(originalPrice)
        : undefined,
    discountPercent:
      discountPercent !== undefined && discountPercent !== null && discountPercent !== ''
        ? Number(discountPercent)
        : undefined,
    inStock: inStock !== undefined ? !!inStock : true,
    isActive: isActive !== undefined ? !!isActive : true,
    isArchived: isArchived !== undefined ? !!isArchived : false,
    imageUrl: imageUrl || undefined,
    rating: rating !== undefined ? Number(rating) : undefined,
    isSpecialOffer: !!isSpecialOffer || category === 'special-offer',
    offerTag: offerTag || undefined,
  };
  menuItems.push(newItem);
  dirtyMenuItemIds.add(newItem.id);
  persistCatalogStore();
  await upsertMenuItemToSupabase(newItem);
  io.emit('menu:updated', menuItems);
  res.json({
    success: true,
    data: newItem,
    message: 'Menu item created successfully',
    timestamp: new Date().toISOString(),
  });
});

// Update an existing menu item (sales can toggle stock; admin can edit everything)
app.patch('/api/menu/:id', requireSalesOrAdmin, async (req: Request, res: Response<ApiResponse<MenuItem>>) => {
  const itemId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!menuItems.some((m) => m.id === itemId)) {
    await syncMenuItemsFromSupabase();
  }
  const item = menuItems.find((m) => m.id === itemId);
  if (!item) {
    return res.status(404).json({
      success: false,
      data: null as unknown as MenuItem,
      message: 'Menu item not found',
      timestamp: new Date().toISOString(),
    });
  }
  const { name, category, flavor, description, price, originalPrice, discountPercent, inStock, isActive, isArchived, imageUrl, rating, isSpecialOffer, offerTag } = req.body;
  const { role } = await getRequesterRole(req);

  // If modifying title, category, price, or core attributes: require admin
  if (role !== 'admin' && (name !== undefined || price !== undefined || originalPrice !== undefined || discountPercent !== undefined || category !== undefined || flavor !== undefined || description !== undefined)) {
    return res.status(403).json({
      success: false,
      data: null as unknown as MenuItem,
      message: 'Access Denied: Only administrators can modify product pricing or core details. Sales personnel may toggle stock availability.',
      timestamp: new Date().toISOString(),
    });
  }

  if (name !== undefined) item.name = String(name).trim();
  if (category !== undefined) item.category = category;
  if (flavor !== undefined) item.flavor = String(flavor).trim();
  if (description !== undefined) item.description = description ? String(description).trim() : undefined;
  if (price !== undefined) item.price = Number(price);
  if (originalPrice !== undefined) {
    item.originalPrice = originalPrice !== null && originalPrice !== '' ? Number(originalPrice) : undefined;
  }
  if (discountPercent !== undefined) {
    item.discountPercent = discountPercent !== null && discountPercent !== '' ? Number(discountPercent) : undefined;
  }
  if (inStock !== undefined) item.inStock = !!inStock;
  if (isActive !== undefined) item.isActive = !!isActive;
  if (isArchived !== undefined) item.isArchived = !!isArchived;
  if (imageUrl !== undefined) item.imageUrl = imageUrl || undefined;
  if (rating !== undefined) item.rating = rating !== null ? Number(rating) : undefined;
  if (isSpecialOffer !== undefined) item.isSpecialOffer = !!isSpecialOffer;
  if (offerTag !== undefined) item.offerTag = offerTag || undefined;

  dirtyMenuItemIds.add(item.id);
  persistCatalogStore();
  await upsertMenuItemToSupabase(item);
  io.emit('menu:updated', menuItems);

  res.json({
    success: true,
    data: item,
    message: 'Menu item updated successfully',
    timestamp: new Date().toISOString(),
  });
});

// Upload product image to Cloudinary (accepts base64 data URI, raw base64, or remote URL)
app.post('/api/admin/upload-image', requireSalesOrAdmin, async (req: Request, res: Response<ApiResponse<{ url: string; publicId?: string }>>) => {
  try {
    const { image, imageUrl, base64, filename, folder } = req.body || {};
    let target = image || base64 || imageUrl;

    if (!target) {
      return res.status(400).json({
        success: false,
        data: { url: '' },
        message: 'No image data or URL provided. Please select or capture an image.',
        timestamp: new Date().toISOString(),
      });
    }

    // Format raw base64 string if missing data URI prefix
    if (typeof target === 'string' && !target.startsWith('data:') && !target.startsWith('http://') && !target.startsWith('https://')) {
      target = `data:image/jpeg;base64,${target}`;
    }

    const cUrl = process.env.CLOUDINARY_URL || '';
    const hasLiveCredentials =
      (cUrl.startsWith('cloudinary://') &&
        !cUrl.includes('<your_api_key>') &&
        !cUrl.includes('<your_api_secret>')) ||
      !!(process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

    if (hasLiveCredentials) {
      const uploadResult = await cloudinary.uploader.upload(target, {
        folder: folder || 'best-cream/products',
        resource_type: 'image',
        transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      });

      return res.json({
        success: true,
        data: {
          url: uploadResult.secure_url,
          publicId: uploadResult.public_id,
        },
        message: 'Image uploaded to Cloudinary successfully',
        timestamp: new Date().toISOString(),
      });
    }

    // If Cloudinary URL has placeholder credentials, notify and gracefully handle
    console.warn('[Cloudinary] Note: Placeholder credentials in apps/server/.env. Replace <your_api_key>:<your_api_secret> with your actual Cloudinary API Key & Secret.');

    if (typeof target === 'string' && (target.startsWith('http://') || target.startsWith('https://'))) {
      return res.json({
        success: true,
        data: { url: target },
        message: 'Image linked successfully (Add real Cloudinary API key in .env for Cloudinary hosting)',
        timestamp: new Date().toISOString(),
      });
    }

    return res.json({
      success: true,
      data: { url: target },
      message: 'Image preview loaded. Add real Cloudinary API credentials in .env to persist to Cloudinary.',
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[Cloudinary Upload Error]', error);
    return res.status(500).json({
      success: false,
      data: { url: '' },
      message: error?.message || 'Failed to upload image to Cloudinary',
      timestamp: new Date().toISOString(),
    });
  }
});

// Delete a menu item (admin only)
app.delete('/api/menu/:id', requireAdmin, async (req: Request, res: Response<ApiResponse<{ id: string }>>) => {
  const itemId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!menuItems.some((m) => m.id === itemId)) {
    await syncMenuItemsFromSupabase();
  }
  const index = menuItems.findIndex((m) => m.id === itemId);
  if (index === -1) {
    return res.status(404).json({
      success: false,
      data: { id: itemId },
      message: 'Menu item not found',
      timestamp: new Date().toISOString(),
    });
  }
  menuItems.splice(index, 1);
  deletedMenuItemIds.add(itemId);
  dirtyMenuItemIds.delete(itemId);
  persistCatalogStore();
  await deleteMenuItemFromSupabase(itemId);
  io.emit('menu:updated', menuItems);
  res.json({
    success: true,
    data: { id: itemId },
    message: 'Menu item deleted successfully',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/orders', async (req: Request, res: Response<ApiResponse<Order[]>>) => {
  const rawCustomerEmail = typeof req.query.customerEmail === 'string' ? req.query.customerEmail.trim().toLowerCase() : '';
  if (!rawCustomerEmail) {
    const { role } = await getRequesterRole(req);
    if (role !== 'admin' && role !== 'sales' && role !== 'staff') {
      return res.status(403).json({
        success: false,
        data: [],
        message: 'Access Denied: Staff, sales, or administrator privileges required to list all orders.',
        timestamp: new Date().toISOString(),
      });
    }
  }
  let allOrders = await fetchLiveOrders();

  if (rawCustomerEmail) {
    allOrders = allOrders.filter((o) => o.customerEmail?.toLowerCase() === rawCustomerEmail);
  }

  res.json({
    success: true,
    data: allOrders,
    timestamp: new Date().toISOString(),
  });
});

const insertOrderToSupabase = async (newOrder: Order): Promise<void> => {
  const basePayload = {
    id: newOrder.id,
    items: newOrder.items,
    total_amount: newOrder.totalAmount,
    payment_method: newOrder.paymentMethod,
    phone_number: newOrder.phoneNumber,
    customer_name: newOrder.customerName,
    payment_status: newOrder.paymentStatus,
    status: newOrder.status,
    status_history: newOrder.statusHistory,
    created_at: newOrder.createdAt,
    delivery_address: newOrder.deliveryAddress,
    delivery_fee: newOrder.deliveryFee,
    distance_km: newOrder.distanceKm,
    latitude: newOrder.latitude,
    longitude: newOrder.longitude,
    order_type: newOrder.orderType,
    preferred_time: newOrder.preferredTime,
    order_instructions: newOrder.orderInstructions,
  };
  try {
    const { error } = await supabase.from('orders').insert({
      ...basePayload,
      customer_email: newOrder.customerEmail ?? null,
    });
    if (error && /customer_email|column/i.test(error.message || '')) {
      await supabase.from('orders').insert(basePayload);
    }
  } catch {
    // Graceful fallback if Supabase table is not configured or offline
  }
};

app.post('/api/orders', async (req: Request, res: Response<ApiResponse<Order>>) => {
  const { items, totalAmount, paymentMethod, phoneNumber, customerName, customerEmail, paymentStatus, deliveryAddress, deliveryFee, distanceKm, latitude, longitude, orderType, preferredTime, orderInstructions } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({
      success: false,
      data: null as unknown as Order,
      message: 'At least one order item is required.',
      timestamp: new Date().toISOString(),
    });
  }

  const newOrder: Order = {
    id: `ORD-${Date.now().toString().slice(-4)}`,
    items,
    totalAmount: Number(totalAmount) || 0,
    paymentMethod: paymentMethod || 'mtn-momo',
    phoneNumber: phoneNumber || '',
    customerName: customerName || (phoneNumber ? `Customer (${phoneNumber.slice(-4)})` : 'Valued Customer'),
    customerEmail: customerEmail ? String(customerEmail).trim().toLowerCase() : undefined,
    paymentStatus: paymentStatus || 'paid',
    status: 'pending',
    statusHistory: [{ status: 'pending', changedAt: new Date().toISOString() }],
    createdAt: new Date().toISOString(),
    deliveryAddress,
    deliveryFee,
    distanceKm,
    latitude,
    longitude,
    orderType,
    preferredTime,
    orderInstructions,
  };
  orders.unshift(newOrder);

  await insertOrderToSupabase(newOrder);

  // Automatically trigger a real-time admin notification
  const newNotif: AdminNotification = {
    id: `notif-${Date.now()}`,
    title: 'New Order Received',
    message: `Order ${newOrder.id} placed by ${newOrder.customerName} for ${newOrder.totalAmount.toLocaleString()} XAF.`,
    type: 'order',
    read: false,
    createdAt: new Date().toISOString(),
    orderId: newOrder.id,
  };
  notifications.unshift(newNotif);

  // 🔴 Real-time broadcast: new order (scoped to staff/admin/sales + customer room)
  emitScopedOrderEvent('order:created', newOrder);
  emitStaffOrdersUpdated(orders);

  res.json({
    success: true,
    data: newOrder,
    message: 'Order placed successfully! Waiting for admin approval.',
    timestamp: new Date().toISOString(),
  });
});

// Status label map for customer notifications
const STATUS_MESSAGES: Record<OrderStatus, string> = {
  pending: 'Your order has been received and is awaiting confirmation.',
  accepted: '✅ Great news! Your order has been accepted and will be prepared shortly.',
  rejected: '❌ Unfortunately your order has been rejected. Please contact us for details.',
  cancelled: '🚫 Your order has been cancelled.',
  preparing: '👨‍🍳 Your order is now being prepared in the kitchen!',
  ready: '🎉 Your order is ready! Come pick it up at the counter.',
  'out-for-delivery': '🛵 Your order is on its way! Our delivery rider is heading to you.',
  completed: '✅ Order completed! Thank you for choosing Best Cream. Enjoy!',
  approved: '✅ Great news! Your order has been accepted and will be prepared shortly.',
  received: '✅ Order completed! Thank you for choosing Best Cream. Enjoy!',
};

// ── Universal Order Status Update ─────────────────────────────────────────────
app.patch('/api/orders/:id/status', requireStaffOrAbove, async (req: Request, res: Response<ApiResponse<Order>>) => {
  const orderId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const { status, note } = req.body as { status: OrderStatus; note?: string };

  const validStatuses: OrderStatus[] = ['pending', 'accepted', 'rejected', 'cancelled', 'preparing', 'ready', 'out-for-delivery', 'completed'];
  if (!validStatuses.includes(status)) {
    return res.status(400).json({
      success: false,
      data: null as unknown as Order,
      message: `Invalid status: "${status}". Valid statuses: ${validStatuses.join(', ')}`,
      timestamp: new Date().toISOString(),
    });
  }

  if (!orders.some((o) => o.id === orderId)) {
    await fetchLiveOrders();
  }
  const order = orders.find((o) => o.id === orderId);
  if (!order) {
    return res.status(404).json({
      success: false,
      data: null as unknown as Order,
      message: 'Order not found',
      timestamp: new Date().toISOString(),
    });
  }

  const changedAt = new Date().toISOString();
  order.status = status;
  if (!order.statusHistory) order.statusHistory = [];
  order.statusHistory.push({ status, changedAt, note });

  // Auto-update payment status on accepted/completed
  if (status === 'accepted' || status === 'completed') {
    order.paymentStatus = 'paid';
  }
  if (status === 'rejected' || status === 'cancelled') {
    if (note) order.cancelReason = note;
  }

  // Save status change to Supabase
  try {
    await supabase.from('orders').update({
      status,
      status_history: order.statusHistory,
      payment_status: order.paymentStatus,
      cancel_reason: order.cancelReason,
      updated_at: changedAt,
    }).eq('id', orderId);
  } catch {
    // Graceful fallback if Supabase table is not configured or offline
  }

  // Dispatch customer notification
  const customerNotif: AdminNotification = {
    id: `notif-status-${orderId}-${Date.now()}`,
    title: `Order ${orderId} → ${status.replace(/-/g, ' ').toUpperCase()}`,
    message: STATUS_MESSAGES[status],
    type: 'order',
    read: false,
    createdAt: changedAt,
    orderId,
  };
  notifications.unshift(customerNotif);

  // 🔴 Real-time broadcast: order status changed (scoped)
  emitScopedOrderEvent('order:status_updated', order);
  emitStaffOrdersUpdated(orders);

  res.json({
    success: true,
    data: order,
    message: `Order ${orderId} updated to "${status}"`,
    timestamp: changedAt,
  });
});

// Legacy endpoints (kept for backwards compatibility)
app.patch('/api/orders/:id/approve', requireStaffOrAbove, (req: Request, res: Response<ApiResponse<Order>>) => {
  req.body = { status: 'accepted' };
  return app._router.handle(
    Object.assign(req, { url: `/api/orders/${req.params.id}/status`, method: 'PATCH' }),
    res,
    () => { }
  );
});

app.patch('/api/orders/:id/receive', requireStaffOrAbove, (req: Request, res: Response<ApiResponse<Order>>) => {
  req.body = { status: 'completed' };
  return app._router.handle(
    Object.assign(req, { url: `/api/orders/${req.params.id}/status`, method: 'PATCH' }),
    res,
    () => { }
  );
});

app.delete('/api/orders/:id', async (req: Request, res: Response<ApiResponse<{ id: string }>>) => {
  const orderId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!orders.some((o) => o.id === orderId)) {
    await fetchLiveOrders();
  }
  const index = orders.findIndex((o) => o.id === orderId);
  if (index === -1) {
    return res.status(404).json({
      success: false,
      data: { id: orderId },
      message: 'Order not found',
      timestamp: new Date().toISOString(),
    });
  }

  const target = orders[index];
  const { role } = await getRequesterRole(req);
  const lockedStatuses: OrderStatus[] = ['accepted', 'preparing', 'ready', 'out-for-delivery'];
  if (role === 'customer' && lockedStatuses.includes(target.status)) {
    return res.status(403).json({
      success: false,
      data: { id: orderId },
      message: 'Active orders being prepared or delivered cannot be deleted.',
      timestamp: new Date().toISOString(),
    });
  }

  orders.splice(index, 1);
  try {
    await supabase.from('orders').delete().eq('id', orderId);
  } catch {
    // Graceful fallback
  }
  emitStaffOrdersUpdated(orders);
  res.json({
    success: true,
    data: { id: orderId },
    message: 'Order deleted successfully',
    timestamp: new Date().toISOString(),
  });
});

// ── Notifications Endpoints ────────────────────────────────────────────────
app.get('/api/admin/notifications', requireSalesOrAdmin, (_req: Request, res: Response<ApiResponse<{ notifications: AdminNotification[]; unreadCount: number }>>) => {
  const unreadCount = notifications.filter((n) => !n.read).length;
  res.json({
    success: true,
    data: {
      notifications,
      unreadCount,
    },
    timestamp: new Date().toISOString(),
  });
});

app.patch('/api/admin/notifications/:id/read', requireSalesOrAdmin, (req: Request, res: Response<ApiResponse<AdminNotification>>) => {
  const notifId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const notif = notifications.find((n) => n.id === notifId);
  if (!notif) {
    return res.status(404).json({
      success: false,
      data: null as unknown as AdminNotification,
      message: 'Notification not found',
      timestamp: new Date().toISOString(),
    });
  }
  notif.read = true;
  res.json({
    success: true,
    data: notif,
    message: 'Notification marked as read',
    timestamp: new Date().toISOString(),
  });
});

app.patch('/api/admin/notifications/mark-all-read', requireSalesOrAdmin, (_req: Request, res: Response<ApiResponse<{ unreadCount: number }>>) => {
  notifications.forEach((n) => {
    n.read = true;
  });
  res.json({
    success: true,
    data: { unreadCount: 0 },
    message: 'All notifications marked as read',
    timestamp: new Date().toISOString(),
  });
});

// ── Admin Analytics & Sales Dashboard Overview ─────────────────────────────
app.get('/api/admin/analytics', requireSalesOrAdmin, async (req: Request, res: Response<ApiResponse<SalesAnalytics>>) => {
  const period = (req.query.period as 'daily' | 'weekly' | 'monthly') || 'daily';
  const customDays = req.query.days ? parseInt(req.query.days as string, 10) : undefined;

  // 1. Retrieve live orders from Supabase
  const allOrders = await fetchLiveOrders();

  // 2. Retrieve registered customer count from Supabase (zero fake offset)
  let registeredCustomers = 0;
  try {
    const { count, error } = await supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'customer');
    if (!error && typeof count === 'number') {
      registeredCustomers = count;
    } else {
      const { data: authData } = await supabase.auth.admin.listUsers();
      if (authData?.users) {
        registeredCustomers = authData.users.length;
      }
    }
  } catch {
    // Derive from unique customer emails in live orders if offline
    registeredCustomers = new Set(allOrders.map((o) => o.customerEmail || o.phoneNumber).filter(Boolean)).size;
  }

  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTodayMs = startOfToday.getTime();

  const sevenDaysAgoMs = now - 7 * MS_PER_DAY;
  const thirtyDaysAgoMs = now - 30 * MS_PER_DAY;

  // 3. Compute statistics
  // A payment is successful if status is 'approved' or 'received'
  const isPaid = (status: Order['status']) =>
    status === 'accepted' || status === 'preparing' || status === 'ready' ||
    status === 'out-for-delivery' || status === 'completed' ||
    // legacy compat
    (status as string) === 'approved' || (status as string) === 'received';

  let salesToday = 0;
  let salesThisWeek = 0;
  let salesThisMonth = 0;
  let totalRevenue = 0;
  let pendingOrders = 0;
  let completedOrders = 0;

  for (const o of allOrders) {
    const orderTime = new Date(o.createdAt).getTime();
    const paid = isPaid(o.status);

    if (paid) {
      totalRevenue += o.totalAmount;
      if (orderTime >= startOfTodayMs) {
        salesToday += o.totalAmount;
      }
      if (orderTime >= sevenDaysAgoMs) {
        salesThisWeek += o.totalAmount;
      }
      if (orderTime >= thirtyDaysAgoMs) {
        salesThisMonth += o.totalAmount;
      }
    }

    if (o.status === 'pending') pendingOrders++;
    if (o.status === 'completed' || (o.status as string) === 'received') completedOrders++;
  }

  const statistics: SalesStatistics = {
    salesToday,
    salesThisWeek,
    salesThisMonth,
    totalRevenue,
    totalOrders: allOrders.length,
    pendingOrders,
    completedOrders,
    registeredCustomers,
  };

  // 4. Compute Sales Chart according to period
  const chartData: SalesChartDataPoint[] = [];

  if (period === 'daily') {
    const numDays = customDays || 7;
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (let i = numDays - 1; i >= 0; i--) {
      const d = new Date(now - i * MS_PER_DAY);
      const dayStart = new Date(d);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(d);
      dayEnd.setHours(23, 59, 59, 999);

      const dayOrders = allOrders.filter((o) => {
        const t = new Date(o.createdAt).getTime();
        return t >= dayStart.getTime() && t <= dayEnd.getTime();
      });

      const dayRevenue = dayOrders
        .filter((o) => isPaid(o.status))
        .reduce((sum, o) => sum + o.totalAmount, 0);

      const label = i === 0 ? 'Today' : i === 1 ? 'Yest' : dayNames[d.getDay()];
      const fullDate = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

      chartData.push({
        label,
        fullDate,
        revenue: dayRevenue,
        ordersCount: dayOrders.length,
      });
    }
  } else if (period === 'weekly') {
    // 4 Weeks
    const weekCount = 4;
    for (let w = weekCount - 1; w >= 0; w--) {
      const startMs = now - (w + 1) * 7 * MS_PER_DAY;
      const endMs = now - w * 7 * MS_PER_DAY;

      const weekOrders = allOrders.filter((o) => {
        const t = new Date(o.createdAt).getTime();
        return t >= startMs && t < endMs;
      });

      const weekRevenue = weekOrders
        .filter((o) => isPaid(o.status))
        .reduce((sum, o) => sum + o.totalAmount, 0);

      const startDate = new Date(startMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const endDate = new Date(endMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

      chartData.push({
        label: `W${weekCount - w}`,
        fullDate: `${startDate} - ${endDate}`,
        revenue: weekRevenue,
        ordersCount: weekOrders.length,
      });
    }
  } else {
    // Monthly (last 6 months)
    const monthCount = 6;
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const current = new Date();

    for (let m = monthCount - 1; m >= 0; m--) {
      const targetMonthDate = new Date(current.getFullYear(), current.getMonth() - m, 1);
      const year = targetMonthDate.getFullYear();
      const monthIndex = targetMonthDate.getMonth();
      const monthStart = new Date(year, monthIndex, 1).getTime();
      const nextMonthStart = new Date(year, monthIndex + 1, 1).getTime();

      const monthOrders = allOrders.filter((o) => {
        const t = new Date(o.createdAt).getTime();
        return t >= monthStart && t < nextMonthStart;
      });

      const monthRevenue = monthOrders
        .filter((o) => isPaid(o.status))
        .reduce((sum, o) => sum + o.totalAmount, 0);

      chartData.push({
        label: monthNames[monthIndex],
        fullDate: `${monthNames[monthIndex]} ${year}`,
        revenue: monthRevenue,
        ordersCount: monthOrders.length,
      });
    }
  }

  const totalPeriodRevenue = chartData.reduce((sum, p) => sum + p.revenue, 0);
  const highest = chartData.reduce(
    (max, cur) => (cur.revenue > max.revenue ? cur : max),
    chartData[0] || { label: '', revenue: 0, ordersCount: 0 }
  );

  res.json({
    success: true,
    data: {
      statistics,
      chart: {
        period,
        data: chartData,
        totalPeriodRevenue,
        highestRevenueDay: highest.label,
      },
    },
    timestamp: new Date().toISOString(),
  });
});

// Admin Authentication Login with Supabase Authentication + Role verification
app.post('/api/admin/login', async (req: Request, res: Response) => {
  const { email, password, pin } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPassword = (password || '').trim();
  const cleanPin = (pin || '').trim();

  // 1. PIN or Master Admin / Sales Fallback
  const isMasterPin = cleanPin === '1234' || cleanPassword === '1234' || cleanPassword === 'admin123';
  const isSalesPin = cleanPin === '1234' || cleanPassword === 'sales123' || cleanPassword === '1234';

  if (cleanEmail === 'sales@bestcream.com' && isSalesPin) {
    const salesUser: User = {
      id: 'sales-1',
      name: 'Sarah Mbarga (Sales)',
      email: 'sales@bestcream.com',
      role: 'sales',
      phone: '+237 670 998 877',
    };
    return res.json({
      success: true,
      data: {
        token: 'bestcream-sales-session-token',
        user: salesUser,
      },
      message: 'Sales authentication successful',
      timestamp: new Date().toISOString(),
    });
  }

  const isMasterIdentifier = !cleanEmail || cleanEmail === 'admin@bestcream.com' || cleanEmail === 'alex@bestcream.com' || cleanEmail.includes('admin');

  if (isMasterPin && isMasterIdentifier) {
    const adminUser: User = {
      id: 'admin-1',
      name: 'Alex Johnson (Admin)',
      email: cleanEmail || 'admin@bestcream.com',
      role: 'admin',
      phone: '+237 670 112 233',
    };

    return res.json({
      success: true,
      data: {
        token: 'bestcream-admin-session-token',
        user: adminUser,
      },
      message: 'Admin authentication successful',
      timestamp: new Date().toISOString(),
    });
  }

  // 2. Authenticate through Supabase Authentication
  if (cleanEmail && (cleanPassword || cleanPin)) {
    const pwdToTry = cleanPassword || cleanPin;
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: pwdToTry,
    });

    if (error || !data.user) {
      return res.status(401).json({
        success: false,
        message: error?.message || 'Invalid admin credentials or PIN.',
        timestamp: new Date().toISOString(),
      });
    }

    // 3. Verify user's role from profiles table / metadata
    const { role, name } = await getUserProfileAndRole(data.user);

    if (role !== 'admin' && role !== 'sales') {
      return res.status(403).json({
        success: false,
        message: 'Access Denied: Only authorized administrators or sales personnel can access this portal.',
        timestamp: new Date().toISOString(),
      });
    }

    const authUser: User = {
      id: data.user.id,
      name,
      email: data.user.email || cleanEmail,
      role,
    };

    return res.json({
      success: true,
      data: {
        token: data.session?.access_token || (role === 'admin' ? 'bestcream-admin-session-token' : 'bestcream-sales-session-token'),
        user: authUser,
      },
      message: `${role === 'admin' ? 'Admin' : 'Sales'} authentication successful`,
      timestamp: new Date().toISOString(),
    });
  }

  return res.status(401).json({
    success: false,
    message: 'Invalid credentials. Please enter your email and password.',
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/users', requireAdmin, (_req: Request, res: Response<ApiResponse<User[]>>) => {
  res.json({
    success: true,
    data: users,
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/auth/signup', async (req: Request, res: Response) => {
  const { email, password, full_name } = req.body || {};
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPassword = (password || '').trim();
  if (!cleanEmail || !cleanPassword) {
    return res.status(400).json({
      success: false,
      error: 'Email and password are required',
      data: null,
      timestamp: new Date().toISOString(),
    });
  }

  const resolvedFullName = (full_name || '').trim() || formatNameFromEmail(cleanEmail);
  const { data, error } = await supabase.auth.admin.createUser({
    email: cleanEmail,
    password: cleanPassword,
    email_confirm: true,
    user_metadata: { full_name: resolvedFullName, role: 'customer' },
  });
  if (error) {
    return res.status(400).json({ success: false, error: error.message, data: null, timestamp: new Date().toISOString() });
  }

  // If profiles table exists, insert initial profile row & cache name
  if (data.user) {
    userProfiles.set(cleanEmail, {
      ...(userProfiles.get(cleanEmail) || { email: cleanEmail }),
      email: cleanEmail,
      name: resolvedFullName,
    });
    try {
      await supabase.from('profiles').insert({
        id: data.user.id,
        email: cleanEmail,
        full_name: resolvedFullName,
        role: 'customer',
      });
    } catch {
      // profiles table might not be migrated yet
    }
  }

  // Automatically sign in the newly created user so client gets a live JWT access_token
  let accessToken: string | undefined;
  try {
    const { data: signInData } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: cleanPassword,
    });
    accessToken = signInData.session?.access_token;
  } catch {
    // Graceful fallback
  }

  return res.json({
    success: true,
    data: {
      user: data.user,
      access_token: accessToken,
      name: resolvedFullName,
      email: cleanEmail,
    },
    timestamp: new Date().toISOString(),
  });
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPassword = (password || '').trim();

  if (!cleanEmail) {
    return res.status(400).json({
      success: false,
      error: 'Email is required',
      data: null,
      timestamp: new Date().toISOString(),
    });
  }

  // 1. Direct Default Staff Accounts (Admin & Sales Personnel)
  if (
    cleanEmail === 'admin@bestcream.com' &&
    (cleanPassword === 'admin123' || cleanPassword === 'Admin@2026!' || cleanPassword === '1234')
  ) {
    const adminUser: User = {
      id: 'admin-1',
      name: 'Alex Johnson (Admin)',
      email: 'admin@bestcream.com',
      role: 'admin',
      phone: '+237 670 112 233',
    };
    return res.json({
      success: true,
      data: {
        access_token: 'bestcream-admin-session-token',
        user: adminUser,
      },
      message: 'Admin authentication successful',
      timestamp: new Date().toISOString(),
    });
  }

  if (
    cleanEmail === 'sales@bestcream.com' &&
    (cleanPassword === 'sales123' || cleanPassword === 'Sales@2026!' || cleanPassword === '1234')
  ) {
    const salesUser: User = {
      id: 'sales-1',
      name: 'Sarah Mbarga (Sales)',
      email: 'sales@bestcream.com',
      role: 'sales',
      phone: '+237 670 998 877',
    };
    return res.json({
      success: true,
      data: {
        access_token: 'bestcream-sales-session-token',
        user: salesUser,
      },
      message: 'Sales personnel authentication successful',
      timestamp: new Date().toISOString(),
    });
  }

  // Legacy Alex admin fallback
  if (cleanEmail === 'alex@bestcream.com' && (cleanPassword === '1234' || cleanPassword === 'admin123')) {
    const adminUser: User = {
      id: 'admin-1',
      name: 'Alex Johnson (Admin)',
      email: 'alex@bestcream.com',
      role: 'admin',
      phone: '+237 670 112 233',
    };
    return res.json({
      success: true,
      data: {
        access_token: 'bestcream-admin-session-token',
        user: adminUser,
      },
      message: 'Admin authentication successful',
      timestamp: new Date().toISOString(),
    });
  }

  // 2. Try Supabase Authentication
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: cleanPassword,
    });

    if (!error && data?.user) {
      // Retrieve user role from profiles / metadata
      const { role, name } = await getUserProfileAndRole(data.user);

      const formattedUser: User = {
        id: data.user.id,
        name,
        email: data.user.email || cleanEmail,
        role,
      };

      const profileEmail = formattedUser.email.toLowerCase().trim();
      if (name) {
        userProfiles.set(profileEmail, {
          ...(userProfiles.get(profileEmail) || { email: profileEmail }),
          email: profileEmail,
          name,
        });
      }

      return res.json({
        success: true,
        data: {
          access_token: data.session?.access_token || 'bestcream-session-token',
          user: formattedUser,
        },
        timestamp: new Date().toISOString(),
      });
    }
  } catch (_) {
    // If Supabase connection fails or is offline, continue to local fallback
  }

  // 3. Fallback to in-memory demo customers (require non-empty password)
  const matchingUser = cleanPassword ? users.find((u) => u.email.toLowerCase() === cleanEmail) : undefined;
  if (matchingUser && (cleanPassword === '1234' || cleanPassword === 'demo123' || cleanPassword === 'password')) {
    return res.json({
      success: true,
      data: {
        access_token: 'bestcream-demo-session-token',
        user: matchingUser,
      },
      timestamp: new Date().toISOString(),
    });
  }

  return res.status(401).json({
    success: false,
    error: 'Invalid email or password',
    data: null,
    timestamp: new Date().toISOString(),
  });
});

// Forgot Password endpoint
app.post('/api/auth/forgot-password', async (req: Request, res: Response) => {
  const { email } = req.body;
  if (!email || !String(email).trim()) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid email address.',
      timestamp: new Date().toISOString(),
    });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail);
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.message,
        timestamp: new Date().toISOString(),
      });
    }
    return res.json({
      success: true,
      message: `Password reset email sent to ${cleanEmail}. Check your inbox.`,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      message: err?.message || 'Failed to send password reset email.',
      timestamp: new Date().toISOString(),
    });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// DAILY MENU — disk-backed & Supabase-synced store
// ══════════════════════════════════════════════════════════════════════════════

function todayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

function normalizeFlavors(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function normalizeMenuItemOverrides(input: unknown): DailyMenuItemOverride[] {
  if (!Array.isArray(input)) return [];
  const byId = new Map<string, DailyMenuItemOverride>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const menuItemId = typeof obj.menuItemId === 'string' ? obj.menuItemId.trim() : '';
    if (!menuItemId) continue;

    const override: DailyMenuItemOverride = {
      menuItemId,
      isAvailable: obj.isAvailable !== false,
    };
    if (typeof obj.dailyPrice === 'number' && Number.isFinite(obj.dailyPrice) && obj.dailyPrice >= 0) {
      override.dailyPrice = obj.dailyPrice;
    }
    if (typeof obj.availableQuantity === 'number' && Number.isFinite(obj.availableQuantity) && obj.availableQuantity >= 0) {
      override.availableQuantity = Math.floor(obj.availableQuantity);
    }
    const itemFlavors = normalizeFlavors(obj.availableFlavors);
    if (itemFlavors.length > 0) {
      override.availableFlavors = itemFlavors;
    }
    byId.set(menuItemId, override);
  }
  return Array.from(byId.values());
}

async function upsertDailyMenuToSupabase(menu: DailyMenu): Promise<boolean> {
  const corePayload = {
    id: menu.id,
    date: menu.date,
    title: menu.title,
    is_published: menu.isPublished,
    items: menu.items,
  };
  const fullPayload = {
    ...corePayload,
    available_flavors: menu.availableFlavors,
    notes: menu.notes ?? '',
    created_at: menu.createdAt,
    updated_at: menu.updatedAt,
  };

  let persisted = false;
  try {
    let { error } = await supabase.from('daily_menus').upsert(fullPayload);
    if (error && /column|schema cache/i.test(error.message || '')) {
      ({ error } = await supabase.from('daily_menus').upsert(corePayload));
    }
    if (!error) {
      persisted = true;
    } else {
      console.warn(`[Persistence] Supabase daily_menus upsert warning (${menu.date}):`, error.message);
    }
  } catch (err: any) {
    console.warn(`[Persistence] Supabase daily_menus upsert error (${menu.date}):`, err?.message || err);
  }

  if (persisted) {
    dirtyDailyMenuIds.delete(menu.id);
    deletedDailyMenuIds.delete(menu.id);
  } else {
    dirtyDailyMenuIds.add(menu.id);
    deletedDailyMenuIds.delete(menu.id);
  }
  persistCatalogStore();
  return persisted;
}

async function deleteDailyMenuFromSupabase(menuId: string): Promise<boolean> {
  let deletedRemotely = false;
  try {
    const { error } = await supabase.from('daily_menus').delete().eq('id', menuId);
    if (!error) {
      deletedRemotely = true;
    } else {
      console.warn(`[Persistence] Supabase daily_menus delete warning (${menuId}):`, error.message);
    }
  } catch (err: any) {
    console.warn(`[Persistence] Supabase daily_menus delete error (${menuId}):`, err?.message || err);
  }
  dirtyDailyMenuIds.delete(menuId);
  if (deletedRemotely) deletedDailyMenuIds.delete(menuId);
  else deletedDailyMenuIds.add(menuId);
  persistCatalogStore();
  return deletedRemotely;
}

const syncDailyMenusFromSupabase = async () => {
  for (const id of Array.from(deletedDailyMenuIds)) {
    try {
      const { error } = await supabase.from('daily_menus').delete().eq('id', id);
      if (!error) deletedDailyMenuIds.delete(id);
    } catch {
      break;
    }
  }
  for (const id of Array.from(dirtyDailyMenuIds)) {
    const localMenu = dailyMenus.find((m) => m.id === id);
    if (localMenu) {
      await upsertDailyMenuToSupabase(localMenu);
    } else {
      dirtyDailyMenuIds.delete(id);
    }
  }

  try {
    const { data: supaMenus, error } = await supabase.from('daily_menus').select('*');
    if (!error && Array.isArray(supaMenus) && supaMenus.length > 0) {
      supaMenus.forEach((row: any) => {
        const mapped: DailyMenu = {
          id: String(row.id),
          date: row.date,
          title: row.title,
          isPublished: Boolean(row.is_published),
          items: normalizeMenuItemOverrides(row.items),
          availableFlavors: normalizeFlavors(row.available_flavors),
          notes: row.notes || '',
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.updated_at || new Date().toISOString(),
        };
        if (deletedDailyMenuIds.has(mapped.id)) return;
        const idx = dailyMenus.findIndex((m) => m.id === mapped.id || m.date === mapped.date);
        // Preserve local dirty menu if it hasn't synced up to Supabase yet
        if (idx >= 0 && dirtyDailyMenuIds.has(dailyMenus[idx].id)) return;
        if (dirtyDailyMenuIds.has(mapped.id)) return;
        if (idx >= 0) dailyMenus[idx] = mapped;
        else dailyMenus.push(mapped);
      });
      persistCatalogStore();
    }
  } catch {
    // Graceful fallback to runtime & disk store
  }
};

// GET /api/admin/daily-menu — list all daily menus sorted by date desc
app.get('/api/admin/daily-menu', requireSalesOrAdmin, async (_req: Request, res: Response) => {
  await syncDailyMenusFromSupabase();
  const sorted = [...dailyMenus].sort((a, b) => b.date.localeCompare(a.date));
  return res.json({ success: true, data: sorted, timestamp: new Date().toISOString() });
});

// POST /api/admin/daily-menu — create a new daily menu (or replace existing for same date)
app.post('/api/admin/daily-menu', requireAdmin, async (req: Request, res: Response) => {
  const { date, title, isPublished, items, availableFlavors, notes } = req.body;
  if (!isValidIsoDate(date)) {
    return res.status(400).json({ success: false, message: 'Valid date (YYYY-MM-DD) is required', timestamp: new Date().toISOString() });
  }
  const cleanDate = date.trim();

  const existing = dailyMenus.findIndex((m) => m.date === cleanDate);
  const now = new Date().toISOString();
  const menu: DailyMenu = {
    id: existing >= 0 ? dailyMenus[existing].id : `menu-${Date.now()}`,
    date: cleanDate,
    title: typeof title === 'string' && title.trim() ? title.trim() : `Menu for ${cleanDate}`,
    isPublished: Boolean(isPublished),
    items: normalizeMenuItemOverrides(items),
    availableFlavors: normalizeFlavors(availableFlavors),
    notes: typeof notes === 'string' ? notes.trim() : '',
    createdAt: existing >= 0 ? dailyMenus[existing].createdAt : now,
    updatedAt: now,
  };

  if (existing >= 0) {
    dailyMenus[existing] = menu;
  } else {
    dailyMenus.push(menu);
  }

  dirtyDailyMenuIds.add(menu.id);
  persistCatalogStore();
  await upsertDailyMenuToSupabase(menu);
  io.emit('daily-menu:updated', { action: 'saved', date: menu.date, isPublished: menu.isPublished, menu });

  return res.json({ success: true, data: menu, timestamp: now });
});

// PUT /api/admin/daily-menu/:id — update a menu (publish/unpublish, modify items/flavors)
app.put('/api/admin/daily-menu/:id', requireAdmin, async (req: Request, res: Response) => {
  const idx = dailyMenus.findIndex((m) => m.id === req.params.id);
  if (idx < 0) return res.status(404).json({ success: false, message: 'Menu not found', timestamp: new Date().toISOString() });

  const current = dailyMenus[idx];
  const body = req.body || {};
  const nextDate = isValidIsoDate(body.date) ? body.date.trim() : current.date;
  const now = new Date().toISOString();

  const updated: DailyMenu = {
    ...current,
    date: nextDate,
    title: body.title !== undefined
      ? (typeof body.title === 'string' && body.title.trim() ? body.title.trim() : `Menu for ${nextDate}`)
      : current.title,
    isPublished: body.isPublished !== undefined ? Boolean(body.isPublished) : current.isPublished,
    items: body.items !== undefined ? normalizeMenuItemOverrides(body.items) : current.items,
    availableFlavors: body.availableFlavors !== undefined ? normalizeFlavors(body.availableFlavors) : current.availableFlavors,
    notes: body.notes !== undefined ? (typeof body.notes === 'string' ? body.notes.trim() : '') : current.notes,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: now,
  };

  dailyMenus[idx] = updated;
  dirtyDailyMenuIds.add(updated.id);
  persistCatalogStore();
  await upsertDailyMenuToSupabase(updated);
  io.emit('daily-menu:updated', { action: 'saved', date: updated.date, isPublished: updated.isPublished, menu: updated });

  return res.json({ success: true, data: updated, timestamp: now });
});

// DELETE /api/admin/daily-menu/:id
app.delete('/api/admin/daily-menu/:id', requireAdmin, async (req: Request, res: Response) => {
  const idx = dailyMenus.findIndex((m) => m.id === req.params.id);
  if (idx < 0) return res.status(404).json({ success: false, message: 'Menu not found', timestamp: new Date().toISOString() });
  const removed = dailyMenus.splice(idx, 1)[0];
  deletedDailyMenuIds.add(removed.id);
  dirtyDailyMenuIds.delete(removed.id);
  persistCatalogStore();
  await deleteDailyMenuFromSupabase(removed.id);
  io.emit('daily-menu:updated', { action: 'deleted', date: removed.date, isPublished: false, menuId: removed.id });
  return res.json({ success: true, data: null, timestamp: new Date().toISOString() });
});

// GET /api/menu/daily — customer-facing: today's published menu with overrides applied
app.get('/api/menu/daily', async (req: Request, res: Response) => {
  await syncMenuItemsFromSupabase();
  await syncDailyMenusFromSupabase();
  const requestedDate = isValidIsoDate(req.query.date) ? req.query.date.trim() : todayStr();
  const menu = dailyMenus.find((m) => m.date === requestedDate && m.isPublished);
  if (!menu) {
    return res.json({ success: true, data: null, timestamp: new Date().toISOString() });
  }
  // Apply overrides to menu items
  const overrideMap = new Map<string, DailyMenuItemOverride>(menu.items.map((it) => [it.menuItemId, it]));
  const enriched = menuItems
    .filter((item) => item.isActive !== false && !item.isArchived)
    .map((item) => {
      const ovr = overrideMap.get(item.id);
      if (ovr && !ovr.isAvailable) return null; // hidden today
      const effectivePrice = ovr?.dailyPrice ?? item.price;
      const hasDailyDiscount = ovr?.dailyPrice !== undefined && ovr.dailyPrice < item.price;
      const inStockToday = ovr?.availableQuantity === 0 ? false : item.inStock;
      return {
        ...item,
        price: effectivePrice,
        originalPrice: item.originalPrice ?? (hasDailyDiscount ? item.price : undefined),
        inStock: inStockToday,
        availableQuantity: ovr?.availableQuantity,
        availableFlavors: ovr?.availableFlavors ?? (item.category === 'ice-cream' ? menu.availableFlavors : undefined),
      };
    })
    .filter(Boolean);

  return res.json({
    success: true,
    data: { menu, items: enriched },
    timestamp: new Date().toISOString(),
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// PAYMENTS — derived from orders
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/admin/payments', requireSalesOrAdmin, async (_req: Request, res: Response) => {
  const sourceOrders = await fetchLiveOrders();

  const transactions: PaymentTransaction[] = sourceOrders.map((order) => ({
    id: `txn-${order.id}`,
    transactionRef: `TXN-${order.id}`,
    orderId: order.id,
    customerName: order.customerName || 'Customer',
    phoneNumber: order.phoneNumber || '',
    amount: order.totalAmount,
    paymentMethod: order.paymentMethod,
    status: (order.paymentStatus as PaymentTransaction['status']) || 'pending',
    providerRef: `REF-${order.id.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`,
    createdAt: order.createdAt,
    fee: Math.round(order.totalAmount * 0.015),
  }));

  transactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return res.json({ success: true, data: transactions, timestamp: new Date().toISOString() });
});

// ══════════════════════════════════════════════════════════════════════════════
// CUSTOMERS — retrieve registered customers from Supabase + orders aggregation
// ══════════════════════════════════════════════════════════════════════════════

app.get('/api/admin/customers', requireSalesOrAdmin, async (_req: Request, res: Response) => {
  const customerMap = new Map<string, CustomerRecord>();

  // 1. Fetch from Supabase profiles
  try {
    const { data: profiles, error: profErr } = await supabase.from('profiles').select('*');
    if (!profErr && profiles && profiles.length > 0) {
      profiles.forEach((p: any) => {
        if (p.role === 'customer' || !p.role) {
          const email = (p.email || '').toLowerCase();
          const existing = customerMap.get(email);
          customerMap.set(email || p.id, {
            id: p.id,
            name: p.full_name || p.name || existing?.name || 'Customer',
            email: p.email || existing?.email || '',
            phone: p.phone || existing?.phone || '+237 670 000 000',
            role: 'customer',
            ordersCount: existing?.ordersCount || 0,
            totalSpent: existing?.totalSpent || 0,
            registeredAt: p.created_at || existing?.registeredAt || new Date().toISOString(),
          });
        }
      });
    }
  } catch (_) { }

  // Also include Supabase Auth customer accounts if not yet in profiles
  try {
    const { data: authData } = await supabase.auth.admin.listUsers();
    if (authData?.users) {
      authData.users.forEach((au) => {
        const email = (au.email || '').toLowerCase();
        if (!email || customerMap.has(email)) return;
        const metaRole = au.app_metadata?.role || au.user_metadata?.role || 'customer';
        if (metaRole === 'customer') {
          customerMap.set(email, {
            id: au.id,
            name: au.user_metadata?.full_name || au.user_metadata?.name || formatNameFromEmail(email),
            email: au.email || email,
            phone: au.phone || '+237 670 000 000',
            role: 'customer',
            ordersCount: 0,
            totalSpent: 0,
            registeredAt: au.created_at || new Date().toISOString(),
          });
        }
      });
    }
  } catch (_) { }

  // 2. Aggregate customer stats & phones from live orders
  const allOrders = await fetchLiveOrders();

  // Cross-reference orders with customers (prefer customerEmail, then phone, then name)
  allOrders.forEach((ord) => {
    const emailKey = (ord.customerEmail || '').toLowerCase().trim();
    const nameKey = (ord.customerName || '').toLowerCase().trim();
    let match = Array.from(customerMap.values()).find(
      (c) =>
        (emailKey && c.email.toLowerCase().trim() === emailKey) ||
        (ord.phoneNumber && c.phone === ord.phoneNumber) ||
        (nameKey && c.name.toLowerCase().trim() === nameKey)
    );

    if (!match && (ord.customerName || emailKey)) {
      const synthId = `cust-${ord.id}`;
      const displayName = ord.customerName || emailKey.split('@')[0] || 'Customer';
      match = {
        id: synthId,
        name: displayName,
        email: emailKey || `${displayName.toLowerCase().replace(/[^a-z0-9]/g, '.')}@bestcream.local`,
        phone: ord.phoneNumber || '+237 670 000 000',
        role: 'customer',
        ordersCount: 0,
        totalSpent: 0,
        registeredAt: ord.createdAt,
        deliveryAddress: ord.deliveryAddress,
      };
      customerMap.set(match.email, match);
    }

    if (match) {
      match.ordersCount = (match.ordersCount || 0) + 1;
      match.totalSpent = (match.totalSpent || 0) + ord.totalAmount;
      if ((!match.phone || match.phone === '+237 670 000 000') && ord.phoneNumber) {
        match.phone = ord.phoneNumber;
      }
      if (!match.deliveryAddress && ord.deliveryAddress) match.deliveryAddress = ord.deliveryAddress;
      if (!match.lastOrderDate || ord.createdAt > match.lastOrderDate) {
        match.lastOrderDate = ord.createdAt;
      }
    }
  });

  const customerList = Array.from(customerMap.values());
  customerList.sort((a, b) => (b.ordersCount || 0) - (a.ordersCount || 0));

  return res.json({
    success: true,
    data: customerList,
    total: customerList.length,
    timestamp: new Date().toISOString(),
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// BUSINESS SETTINGS
// ══════════════════════════════════════════════════════════════════════════════

let businessSettings: BusinessSettings = {
  businessName: 'Best Cream',
  logoUrl: 'https://images.unsplash.com/photo-1570197788417-0e82375c9371?w=500&auto=format&fit=crop&q=80',
  phone: '+237 670 123 456',
  email: 'contact@bestcream.cm',
  address: 'Centre-ville, Yaoundé, Cameroon',
  openingTime: '08:00',
  closingTime: '22:00',
  operatingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  isDeliveryAvailable: true,
  baseDeliveryFee: 1000,
  minOrderAmount: 2000,
  isPickupAvailable: true,
  currency: 'XAF',
  tagline: 'Handcrafted Ice Creams & Hot Fluffy Pancakes',
  updatedAt: new Date().toISOString(),
};

// GET /api/settings — public & admin endpoint
app.get('/api/settings', async (_req: Request, res: Response) => {
  // Try loading from Supabase if table exists
  try {
    const { data, error } = await supabase.from('settings').select('*').limit(1).single();
    if (!error && data) {
      businessSettings = {
        ...businessSettings,
        businessName: data.business_name || businessSettings.businessName,
        logoUrl: data.logo_url || businessSettings.logoUrl,
        phone: data.phone || businessSettings.phone,
        email: data.email || businessSettings.email,
        address: data.address || businessSettings.address,
        openingTime: data.opening_time || businessSettings.openingTime,
        closingTime: data.closing_time || businessSettings.closingTime,
        operatingDays: data.operating_days || businessSettings.operatingDays,
        isDeliveryAvailable: data.is_delivery_available ?? businessSettings.isDeliveryAvailable,
        baseDeliveryFee: data.base_delivery_fee ?? businessSettings.baseDeliveryFee,
        minOrderAmount: data.min_order_amount ?? businessSettings.minOrderAmount,
        isPickupAvailable: data.is_pickup_available ?? businessSettings.isPickupAvailable,
        tagline: data.tagline || businessSettings.tagline,
        updatedAt: data.updated_at || businessSettings.updatedAt,
      };
    }
  } catch (_) { }

  return res.json({
    success: true,
    data: businessSettings,
    timestamp: new Date().toISOString(),
  });
});

// PUT /api/admin/settings — update business settings (strictly admin only)
app.put('/api/admin/settings', requireAdmin, async (req: Request, res: Response) => {
  const incoming = req.body as Partial<BusinessSettings>;
  const now = new Date().toISOString();

  businessSettings = {
    ...businessSettings,
    ...incoming,
    operatingDays: incoming.operatingDays || businessSettings.operatingDays,
    updatedAt: now,
  };

  // Best-effort sync to Supabase
  try {
    await supabase.from('settings').upsert({
      id: 'default',
      business_name: businessSettings.businessName,
      logo_url: businessSettings.logoUrl,
      phone: businessSettings.phone,
      email: businessSettings.email,
      address: businessSettings.address,
      opening_time: businessSettings.openingTime,
      closing_time: businessSettings.closingTime,
      operating_days: businessSettings.operatingDays,
      is_delivery_available: businessSettings.isDeliveryAvailable,
      base_delivery_fee: businessSettings.baseDeliveryFee,
      min_order_amount: businessSettings.minOrderAmount,
      is_pickup_available: businessSettings.isPickupAvailable,
      tagline: businessSettings.tagline,
      updated_at: now,
    });
  } catch (_) { }

  // 🔴 Real-time broadcast: settings changed
  io.emit('settings:updated', businessSettings);

  return res.json({
    success: true,
    data: businessSettings,
    message: 'Business settings updated successfully',
    timestamp: now,
  });
});

// ══════════════════════════════════════════════════════════════════════════════
async function hydrateLiveDataOnBoot() {
  loadCatalogStore();
  try {
    await syncMenuItemsFromSupabase();
    const { data: supaToppings } = await supabase.from('toppings').select('*');
    if (Array.isArray(supaToppings)) {
      liveToppings.splice(
        0,
        liveToppings.length,
        ...supaToppings.map((row: any) => ({
          id: String(row.id),
          name: row.name,
          tag: row.tag || '',
          emoji: row.emoji || '🍓',
          price: Number(row.price || 0),
          inStock: row.in_stock ?? true,
        }))
      );
    }
    await fetchLiveOrders();
    await syncDailyMenusFromSupabase();
  } catch {
    // Offline fallback
  }
}

if (process.env.NODE_ENV !== 'test') {
  hydrateLiveDataOnBoot();
  server.listen(PORT, () => {
    console.log(`🍦 Best Cream API & Socket.IO running on http://localhost:${PORT}`);
  });
}

export { app, server, io, loadCatalogStore, persistCatalogStore, hydrateLiveDataOnBoot };
