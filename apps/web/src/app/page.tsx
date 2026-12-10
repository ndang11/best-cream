'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { io } from 'socket.io-client';
import {
  ShoppingBag,
  Star,
  Heart,
  Search,
  Plus,
  Minus,
  X,
  MapPin,
  Clock,
  ShieldCheck,
  Sparkles,
  LogIn,
  LogOut,
  CheckCircle2,
} from 'lucide-react';
import {
  resolveOfferDetails,
  type MenuItem,
  type Order,
  type ProductTopping,
  type ProductReview,
  type BusinessSettings,
} from '@best-cream/shared';
import { API_URL, formatXAF } from '@/lib/api';

interface CartEntry {
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  flavor?: string;
  category?: MenuItem['category'];
  servingStyle?: string;
  sizeOption?: string;
  pancakeStyle?: string;
  selectedToppings: { name: string; price: number }[];
  specialNotes?: string;
}

const WEB_SESSION_KEY = 'bestcream_web_session';
const WEB_CART_KEY = 'bestcream_web_cart';

export default function HomePage() {
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [toppings, setToppings] = useState<ProductTopping[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<'menu' | 'deals' | 'orders'>('menu');
  const [category, setCategory] = useState<'all' | 'ice-cream' | 'pancake' | 'combo'>('all');
  const [search, setSearch] = useState('');

  // Customer session state
  const [userEmail, setUserEmail] = useState('customer@bestcream.com');
  const [userName, setUserName] = useState('Valued Customer');
  const [authToken, setAuthToken] = useState<string | undefined>(undefined);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  // Product customization modal
  const [selectedProduct, setSelectedProduct] = useState<MenuItem | null>(null);
  const [servingStyle, setServingStyle] = useState<'cone' | 'cup'>('cone');
  const [scoopSize, setScoopSize] = useState<'single' | 'double' | 'triple'>('single');
  const [pancakeStyle, setPancakeStyle] = useState<'normal' | 'chocolate'>('normal');
  const [chosenToppings, setChosenToppings] = useState<Record<string, boolean>>({});
  const [specialNotes, setSpecialNotes] = useState('');
  const [qty, setQty] = useState(1);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  // Cart & Checkout
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [orderType, setOrderType] = useState<'delivery' | 'pickup'>('delivery');
  const [paymentMethod, setPaymentMethod] = useState<'mtn-momo' | 'orange-money'>('mtn-momo');
  const [phoneNumber, setPhoneNumber] = useState('+237 670 000 000');
  const [deliveryAddress, setDeliveryAddress] = useState('Bastos, Yaoundé');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [menuRes, toppingsRes, settingsRes, ordersRes, favRes] = await Promise.all([
        fetch(`${API_URL}/api/menu`),
        fetch(`${API_URL}/api/toppings`),
        fetch(`${API_URL}/api/settings`),
        fetch(`${API_URL}/api/orders?customerEmail=${encodeURIComponent(userEmail)}`),
        fetch(`${API_URL}/api/favorites?userEmail=${encodeURIComponent(userEmail)}`),
      ]);
      const [menuJson, toppingsJson, settingsJson, ordersJson, favJson] = await Promise.all([
        menuRes.json(),
        toppingsRes.json(),
        settingsRes.json(),
        ordersRes.json(),
        favRes.json(),
      ]);
      if (menuJson.success) setMenuItems(menuJson.data || []);
      if (toppingsJson.success) setToppings(toppingsJson.data || []);
      if (settingsJson.success) setSettings(settingsJson.data);
      if (ordersJson.success) setOrders(ordersJson.data || []);
      if (favJson.success) setFavorites(favJson.data || []);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [userEmail]);

  useEffect(() => {
    try {
      const savedSession = localStorage.getItem(WEB_SESSION_KEY);
      if (savedSession) {
        const parsed = JSON.parse(savedSession);
        if (parsed.userEmail) setUserEmail(parsed.userEmail);
        if (parsed.userName) setUserName(parsed.userName);
        if (parsed.authToken) setAuthToken(parsed.authToken);
      }
      const savedCart = localStorage.getItem(WEB_CART_KEY);
      if (savedCart) {
        const parsedCart = JSON.parse(savedCart);
        if (Array.isArray(parsedCart)) setCart(parsedCart);
      }
    } catch {
      // ignore storage errors
    } finally {
      setCartHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!cartHydrated) return;
    try {
      localStorage.setItem(WEB_CART_KEY, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart, cartHydrated]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useEffect(() => {
    const socket = io(API_URL, {
      transports: ['websocket'],
      auth: authToken ? { token: authToken } : {},
    });
    socket.on('order:status_updated', (updated: Order) => {
      setOrders((prev) =>
        prev.some((o) => o.id === updated.id)
          ? prev.map((o) => (o.id === updated.id ? updated : o))
          : prev
      );
    });
    socket.on('settings:updated', (updated: BusinessSettings) => {
      if (updated) setSettings(updated);
    });
    socket.on('menu:updated', (updatedMenu: MenuItem[]) => {
      if (Array.isArray(updatedMenu)) setMenuItems(updatedMenu);
    });
    return () => {
      socket.disconnect();
    };
  }, [authToken]);

  const openProduct = async (item: MenuItem) => {
    setSelectedProduct(item);
    setServingStyle('cone');
    setScoopSize('single');
    setPancakeStyle(item.name.toLowerCase().includes('chocolate') ? 'chocolate' : 'normal');
    setChosenToppings({});
    setSpecialNotes('');
    setQty(1);
    setReviewRating(5);
    setReviewComment('');
    try {
      const res = await fetch(`${API_URL}/api/products/${item.id}/reviews`);
      const json = await res.json();
      if (json.success && json.data) {
        setReviews(json.data.reviews || []);
      }
    } catch {
      setReviews([]);
    }
  };

  const toggleFavorite = async (productId: string) => {
    try {
      const res = await fetch(`${API_URL}/api/favorites/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userEmail, productId }),
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setFavorites(json.data);
      }
    } catch {}
  };

  const submitReview = async () => {
    if (!selectedProduct || !reviewComment.trim()) return;
    try {
      const res = await fetch(`${API_URL}/api/products/${selectedProduct.id}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userName,
          rating: reviewRating,
          comment: reviewComment.trim(),
        }),
      });
      const json = await res.json();
      if (json.success && json.data) {
        setReviews((prev) => [json.data, ...prev]);
        setReviewComment('');
        if (json.averageRating) {
          setMenuItems((prev) =>
            prev.map((m) => (m.id === selectedProduct.id ? { ...m, rating: json.averageRating } : m))
          );
          setSelectedProduct((prev) => (prev ? { ...prev, rating: json.averageRating } : prev));
        }
      }
    } catch {}
  };

  const unitPrice = useMemo(() => {
    if (!selectedProduct) return 0;
    let price = resolveOfferDetails(selectedProduct).offerPrice;
    if (selectedProduct.category === 'ice-cream') {
      if (scoopSize === 'double') price += 1000;
      if (scoopSize === 'triple') price += 1800;
    }
    if (selectedProduct.category === 'pancake' && pancakeStyle === 'chocolate') {
      price += 500;
    }
    toppings.forEach((tp) => {
      if (chosenToppings[tp.id]) price += tp.price;
    });
    return price;
  }, [selectedProduct, scoopSize, pancakeStyle, chosenToppings, toppings]);

  const addToCart = () => {
    if (!selectedProduct) return;
    const pickedToppings = toppings
      .filter((tp) => chosenToppings[tp.id])
      .map((tp) => ({ name: tp.name, price: tp.price }));

    const entry: CartEntry = {
      menuItemId: selectedProduct.id,
      name: selectedProduct.name,
      price: unitPrice,
      quantity: qty,
      flavor: selectedProduct.flavor,
      category: selectedProduct.category,
      servingStyle: selectedProduct.category === 'ice-cream' ? servingStyle : undefined,
      sizeOption: selectedProduct.category === 'ice-cream' ? scoopSize : undefined,
      pancakeStyle: selectedProduct.category === 'pancake' ? pancakeStyle : undefined,
      selectedToppings: pickedToppings,
      specialNotes: specialNotes.trim() || undefined,
    };

    setCart((prev) => [...prev, entry]);
    setSelectedProduct(null);
    setCartOpen(true);
  };

  const cartSubtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const deliveryFee = orderType === 'pickup' ? 0 : (settings?.baseDeliveryFee ?? 1000);
  const grandTotal = cartSubtotal + (cart.length > 0 ? deliveryFee : 0);

  const handleCheckout = async () => {
    setCheckoutError('');
    if (cart.length === 0) return;
    if (orderType === 'delivery' && settings?.isDeliveryAvailable === false) {
      setCheckoutError('Delivery is currently paused. Please choose Store Pickup.');
      return;
    }
    if (orderType === 'pickup' && settings?.isPickupAvailable === false) {
      setCheckoutError('Store pickup is currently paused. Please choose Delivery.');
      return;
    }
    if (settings && settings.minOrderAmount > 0 && cartSubtotal < settings.minOrderAmount) {
      setCheckoutError(`Minimum order is ${formatXAF(settings.minOrderAmount)}.`);
      return;
    }

    setPlacingOrder(true);
    try {
      const res = await fetch(`${API_URL}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map((c, idx) => ({ id: `item-${Date.now()}-${idx}`, ...c })),
          totalAmount: grandTotal,
          paymentMethod,
          phoneNumber,
          customerName: userName,
          customerEmail: userEmail,
          orderType,
          deliveryAddress: orderType === 'pickup' ? 'Pickup at Centre-ville, Yaoundé' : deliveryAddress,
          deliveryFee,
        }),
      });
      const json = await res.json();
      if (json.success && json.data) {
        setOrders((prev) => [json.data, ...prev]);
        setCart([]);
        setCartOpen(false);
        setActiveTab('orders');
      } else {
        setCheckoutError(json.message || 'Could not place order.');
      }
    } catch {
      setCheckoutError('Could not connect to server.');
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const res = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const json = await res.json();
      if (json.success && json.data?.user) {
        const nextEmail = json.data.user.email;
        const nextName = json.data.user.name || 'Customer';
        const nextToken = json.data.access_token;
        setUserEmail(nextEmail);
        setUserName(nextName);
        setAuthToken(nextToken);
        try {
          localStorage.setItem(
            WEB_SESSION_KEY,
            JSON.stringify({ userEmail: nextEmail, userName: nextName, authToken: nextToken })
          );
        } catch {
          // ignore
        }
        setLoginOpen(false);
      } else {
        setLoginError(json.error || json.message || 'Invalid credentials');
      }
    } catch {
      setLoginError('Unable to reach server');
    }
  };

  const filteredMenu = menuItems.filter((item) => {
    if (item.isActive === false || item.isArchived) return false;
    if (activeTab === 'deals' && !item.isSpecialOffer && item.category !== 'special-offer') return false;
    if (activeTab === 'menu' && category !== 'all' && item.category !== category) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        (item.flavor || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-creamBg">
      {/* Navbar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-vanillaCreamDark">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/splash-hero.jpg"
              alt="Best Cream And Pancakes"
              className="w-10 h-10 rounded-xl object-cover"
            />
            <div>
              <h1 className="text-lg font-black tracking-tight leading-none">
                <span className="text-[#111111]">Best </span>
                <span className="text-butterYellow">Cream </span>
                <span className="text-[#111111]">And </span>
                <span className="text-butterYellow">Pancakes</span>
              </h1>
              <p className="text-[11px] font-bold text-chocolateBrownMuted">
                {settings?.address || 'Centre-ville, Yaoundé'} • {settings?.openingTime || '09:00'}–{settings?.closingTime || '22:00'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/admin"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-vanillaCreamDark text-xs font-bold text-chocolateBrown hover:bg-hoverSurface"
            >
              <ShieldCheck className="w-4 h-4" />
              Admin Portal
            </Link>

            {authToken ? (
              <button
                onClick={() => {
                  setAuthToken(undefined);
                  setUserEmail('customer@bestcream.com');
                  setUserName('Valued Customer');
                  try {
                    localStorage.removeItem(WEB_SESSION_KEY);
                  } catch {
                    // ignore
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-vanillaCreamDark text-xs font-bold text-chocolateBrown hover:bg-hoverSurface"
              >
                <LogOut className="w-4 h-4" />
                {userName.split(' ')[0]}
              </button>
            ) : (
              <button
                onClick={() => setLoginOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-vanillaCreamDark text-xs font-bold text-chocolateBrown hover:bg-hoverSurface"
              >
                <LogIn className="w-4 h-4" />
                Sign In
              </button>
            )}

            <button
              onClick={() => setCartOpen(true)}
              className="relative inline-flex items-center gap-2 bg-strawberryPink hover:bg-strawberryPinkDark text-white px-4 py-2 rounded-xl text-xs font-black shadow-sm"
            >
              <ShoppingBag className="w-4 h-4 text-white" />
              <span>Cart</span>
              {cart.length > 0 && (
                <span className="bg-butterYellow text-chocolateBrown px-1.5 py-0.5 rounded-full text-[10px] font-black">
                  {cart.reduce((s, c) => s + c.quantity, 0)}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Banner */}
      <section className="max-w-6xl mx-auto px-4 pt-6 pb-4">
        <div className="bg-white rounded-3xl border border-vanillaCreamDark p-6 md:p-8 flex flex-col md:flex-row items-center justify-between gap-6 shadow-sm">
          <div className="max-w-xl">
            <span className="inline-flex items-center gap-1.5 bg-butterYellowLight text-chocolateBrown text-[11px] font-black uppercase tracking-wider px-3 py-1 rounded-full mb-3">
              <Sparkles className="w-3.5 h-3.5 text-butterYellow" />
              Artisanal Gelato & Fluffy Stacks
            </span>
            <h2 className="text-3xl md:text-4xl font-black tracking-tight leading-tight mb-3">
              <span className="text-[#111111]">Best </span>
              <span className="text-butterYellow">Cream </span>
              <span className="text-[#111111]">And </span>
              <span className="text-butterYellow">Pancakes</span>
            </h2>
            <p className="text-sm text-chocolateBrownLight mb-5">
              Handcrafted ice creams, warm Belgian chocolate pancakes, and custom toppings delivered across Yaoundé with MTN MoMo & Orange Money.
            </p>
            <div className="flex flex-wrap gap-2">
              {(['menu', 'deals', 'orders'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 rounded-xl text-xs font-black capitalize transition ${
                    activeTab === tab
                      ? 'bg-[#111111] text-white'
                      : 'bg-creamBg text-chocolateBrown border border-vanillaCreamDark'
                  }`}
                >
                  {tab === 'deals' ? 'Special Offers' : tab === 'orders' ? `My Orders (${orders.length})` : 'Browse Menu'}
                </button>
              ))}
            </div>
          </div>

          <img
            src="/splash-hero.jpg"
            alt="Best Cream Hero"
            className="w-48 h-48 md:w-56 md:h-56 rounded-3xl object-cover"
          />
        </div>
      </section>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 pb-16">
        {activeTab !== 'orders' ? (
          <>
            {/* Search + Category Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-6">
              {activeTab === 'menu' ? (
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'all', label: 'All Treats' },
                      { id: 'ice-cream', label: 'Ice Cream' },
                      { id: 'pancake', label: 'Pancakes' },
                      { id: 'combo', label: 'Combos' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setCategory(c.id)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border ${
                        category === c.id
                          ? 'bg-strawberryPink text-white border-strawberryPink'
                          : 'bg-white text-chocolateBrown border-vanillaCreamDark'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              ) : (
                <h3 className="text-lg font-black text-chocolateBrown">Promotional Special Offers</h3>
              )}

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-chocolateBrownMuted absolute left-3.5 top-3" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search flavors, pancakes..."
                  className="w-full bg-white border border-vanillaCreamDark rounded-xl pl-10 pr-4 py-2 text-xs font-semibold focus:outline-none focus:border-butterYellow"
                />
              </div>
            </div>

            {loading ? (
              <div className="py-16 text-center text-sm font-bold text-chocolateBrownMuted">
                Loading handcrafted menu...
              </div>
            ) : filteredMenu.length === 0 ? (
              <div className="bg-white rounded-3xl border border-vanillaCreamDark p-10 text-center text-sm font-bold text-chocolateBrownMuted">
                No matching products found.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredMenu.map((item) => {
                  const isFav = favorites.includes(String(item.id));
                  const offer = resolveOfferDetails(item);
                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-3xl border border-vanillaCreamDark overflow-hidden shadow-sm hover:shadow-md transition flex flex-col"
                    >
                      <div className="relative h-44 bg-vanillaCream">
                        {item.imageUrl ? (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        ) : null}
                        {offer.isOffer && (
                          <div className="absolute top-3 left-3 flex items-center gap-1.5">
                            <span className="bg-butterYellow text-[#111111] text-[10px] font-black uppercase px-2.5 py-1 rounded-full">
                              {offer.badgeText}
                            </span>
                            {offer.savingsAmount > 0 && (
                              <span className="bg-emerald-600 text-white text-[10px] font-black px-2 py-1 rounded-full">
                                -{offer.discountPercent || Math.round((offer.savingsAmount / (offer.originalPrice || 1)) * 100)}%
                              </span>
                            )}
                          </div>
                        )}
                        <button
                          onClick={() => toggleFavorite(item.id)}
                          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/90 flex items-center justify-center shadow"
                          title="Toggle favorite"
                        >
                          <Heart
                            className={`w-4 h-4 ${
                              isFav ? 'fill-strawberryPink text-strawberryPink' : 'text-chocolateBrownMuted'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <h4 className="font-black text-base text-chocolateBrown">{item.name}</h4>
                            {item.rating !== undefined && (
                              <span className="inline-flex items-center gap-1 text-xs font-black text-amber-600">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                {item.rating.toFixed(1)}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-semibold text-strawberryPink mb-1">{item.flavor}</p>
                          {item.description && (
                            <p className="text-xs text-chocolateBrownMuted line-clamp-2 mb-3">
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-3 border-t border-vanillaCreamDark">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-base font-black text-chocolateBrown">
                              {formatXAF(offer.offerPrice)}
                            </span>
                            {offer.originalPrice && offer.originalPrice > offer.offerPrice && (
                              <span className="text-xs font-bold text-chocolateBrownMuted line-through">
                                {formatXAF(offer.originalPrice)}
                              </span>
                            )}
                          </div>
                          <button
                            disabled={!item.inStock}
                            onClick={() => openProduct(item)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-black ${
                              item.inStock
                                ? 'bg-chocolateBrown text-white hover:bg-chocolateBrownDark'
                                : 'bg-gray-200 text-gray-500 cursor-not-allowed'
                            }`}
                          >
                            {item.inStock ? 'Customize & Add' : 'Sold Out'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="space-y-4">
            <h3 className="text-lg font-black text-chocolateBrown">Your Orders</h3>
            {orders.length === 0 ? (
              <div className="bg-white rounded-3xl border border-vanillaCreamDark p-10 text-center text-sm font-bold text-chocolateBrownMuted">
                You haven&apos;t placed any orders yet.
              </div>
            ) : (
              orders.map((order) => (
                <div
                  key={order.id}
                  className="bg-white rounded-3xl border border-vanillaCreamDark p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div>
                      <span className="font-black text-sm text-chocolateBrown">{order.id}</span>
                      <span className="ml-2 text-xs font-semibold text-chocolateBrownMuted">
                        {new Date(order.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-butterYellowLight text-chocolateBrown text-xs font-black uppercase">
                      {order.status.replace(/-/g, ' ')}
                    </span>
                  </div>
                  <div className="space-y-1.5 mb-3">
                    {order.items.map((it, idx) => (
                      <div key={idx} className="text-xs text-chocolateBrownLight flex justify-between">
                        <span>
                          {it.quantity}× {it.name}
                          {it.servingStyle ? ` (${it.servingStyle})` : ''}
                          {it.pancakeStyle ? ` (${it.pancakeStyle})` : ''}
                          {it.selectedToppings?.length
                            ? ` + ${it.selectedToppings.map((t) => t.name).join(', ')}`
                            : ''}
                        </span>
                        <span className="font-bold">{formatXAF(it.price * it.quantity)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-vanillaCreamDark text-xs font-black">
                    <span className="text-chocolateBrownMuted">
                      {order.orderType === 'pickup' ? 'Store Pickup' : order.deliveryAddress}
                    </span>
                    <span className="text-sm text-chocolateBrown">{formatXAF(order.totalAmount)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </main>

      {/* Product Customization & Reviews Modal */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 border border-vanillaCreamDark">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-xl font-black text-chocolateBrown">{selectedProduct.name}</h3>
                <p className="text-xs font-semibold text-strawberryPink">{selectedProduct.flavor}</p>
              </div>
              <button onClick={() => setSelectedProduct(null)} className="p-1.5 rounded-full hover:bg-creamBg">
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedProduct.category === 'ice-cream' && (
              <div className="mb-4 space-y-3">
                <div>
                  <p className="text-xs font-black uppercase text-chocolateBrownMuted mb-1.5">Serving Style</p>
                  <div className="flex gap-2">
                    {(['cone', 'cup'] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => setServingStyle(s)}
                        className={`flex-1 py-2 rounded-xl text-xs font-black capitalize border ${
                          servingStyle === s
                            ? 'bg-strawberryPinkLight border-strawberryPink text-strawberryPink'
                            : 'border-vanillaCreamDark text-chocolateBrown'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-black uppercase text-chocolateBrownMuted mb-1.5">Scoop Size</p>
                  <div className="flex gap-2">
                    {(['single', 'double', 'triple'] as const).map((sz) => (
                      <button
                        key={sz}
                        onClick={() => setScoopSize(sz)}
                        className={`flex-1 py-2 rounded-xl text-xs font-black capitalize border ${
                          scoopSize === sz
                            ? 'bg-butterYellowLight border-butterYellow text-chocolateBrown'
                            : 'border-vanillaCreamDark text-chocolateBrown'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {selectedProduct.category === 'pancake' && (
              <div className="mb-4">
                <p className="text-xs font-black uppercase text-chocolateBrownMuted mb-1.5">Batter Style</p>
                <div className="flex gap-2">
                  {(['normal', 'chocolate'] as const).map((ps) => (
                    <button
                      key={ps}
                      onClick={() => setPancakeStyle(ps)}
                      className={`flex-1 py-2 rounded-xl text-xs font-black capitalize border ${
                        pancakeStyle === ps
                          ? 'bg-butterYellowLight border-butterYellow text-chocolateBrown'
                          : 'border-vanillaCreamDark text-chocolateBrown'
                      }`}
                    >
                      {ps === 'chocolate' ? 'Chocolate (+500 XAF)' : 'Classic Buttermilk'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {toppings.length > 0 && (
              <div className="mb-4">
                <p className="text-xs font-black uppercase text-chocolateBrownMuted mb-1.5">Add Toppings</p>
                <div className="space-y-1.5">
                  {toppings.map((tp) => (
                    <label
                      key={tp.id}
                      className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                        chosenToppings[tp.id]
                          ? 'bg-butterYellowLight border-butterYellow'
                          : 'border-vanillaCreamDark'
                      } ${!tp.inStock ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <span className="font-bold">
                        <input
                          type="checkbox"
                          disabled={!tp.inStock}
                          checked={!!chosenToppings[tp.id]}
                          onChange={(e) =>
                            setChosenToppings((prev) => ({ ...prev, [tp.id]: e.target.checked }))
                          }
                          className="mr-2"
                        />
                        {tp.name}
                      </span>
                      <span className="font-black">+{formatXAF(tp.price)}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-4">
              <p className="text-xs font-black uppercase text-chocolateBrownMuted mb-1.5">Kitchen Notes</p>
              <input
                value={specialNotes}
                onChange={(e) => setSpecialNotes(e.target.value)}
                placeholder="Any allergy or preparation request..."
                className="w-full border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
              />
            </div>

            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-2 border border-vanillaCreamDark rounded-xl px-2 py-1">
                <button onClick={() => setQty((q) => Math.max(1, q - 1))} className="p-1">
                  <Minus className="w-4 h-4" />
                </button>
                <span className="text-sm font-black w-6 text-center">{qty}</span>
                <button onClick={() => setQty((q) => q + 1)} className="p-1">
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                onClick={addToCart}
                className="flex-1 bg-strawberryPink hover:bg-strawberryPinkDark text-white py-3 rounded-xl text-xs font-black shadow-sm"
              >
                Add to Cart • {formatXAF(unitPrice * qty)}
              </button>
            </div>

            {/* Reviews Section */}
            <div className="border-t border-vanillaCreamDark pt-4">
              <h4 className="text-xs font-black uppercase text-chocolateBrownMuted mb-2">
                Reviews ({reviews.length})
              </h4>
              <div className="flex gap-2 mb-3">
                <select
                  value={reviewRating}
                  onChange={(e) => setReviewRating(Number(e.target.value))}
                  className="border border-vanillaCreamDark rounded-xl px-2 py-1.5 text-xs font-bold"
                >
                  {[5, 4, 3, 2, 1].map((r) => (
                    <option key={r} value={r}>
                      {r} ★
                    </option>
                  ))}
                </select>
                <input
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Write a review..."
                  className="flex-1 border border-vanillaCreamDark rounded-xl px-3 py-1.5 text-xs"
                />
                <button
                  onClick={submitReview}
                  className="bg-butterYellow text-[#111111] px-3 py-1.5 rounded-xl text-xs font-black"
                >
                  Post
                </button>
              </div>
              <div className="space-y-2 max-h-36 overflow-y-auto">
                {reviews.map((rev) => (
                  <div key={rev.id} className="bg-creamBg rounded-xl p-2.5 text-xs">
                    <div className="flex justify-between font-bold mb-0.5">
                      <span>{rev.userName}</span>
                      <span className="text-amber-600">{'★'.repeat(rev.rating)}</span>
                    </div>
                    <p className="text-chocolateBrownLight">{rev.comment}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cart & Checkout Modal */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex justify-end">
          <div className="bg-white w-full max-w-md h-full overflow-y-auto p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-vanillaCreamDark">
                <h3 className="text-lg font-black">Your Cart</h3>
                <button onClick={() => setCartOpen(false)} className="p-1.5 rounded-full hover:bg-creamBg">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {cart.length === 0 ? (
                <p className="text-sm text-chocolateBrownMuted py-12 text-center">Your cart is empty.</p>
              ) : (
                <div className="space-y-3 mb-5">
                  {cart.map((item, idx) => (
                    <div key={idx} className="bg-creamBg rounded-2xl p-3 text-xs border border-vanillaCreamDark">
                      <div className="flex justify-between font-black mb-1">
                        <span>
                          {item.quantity}× {item.name}
                        </span>
                        <button
                          onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-red-500"
                        >
                          Remove
                        </button>
                      </div>
                      {item.selectedToppings.length > 0 && (
                        <p className="text-chocolateBrownMuted">
                          + {item.selectedToppings.map((t) => t.name).join(', ')}
                        </p>
                      )}
                      {item.specialNotes && <p className="text-strawberryPink mt-0.5">📝 {item.specialNotes}</p>}
                      <p className="font-black mt-1">{formatXAF(item.price * item.quantity)}</p>
                    </div>
                  ))}
                </div>
              )}

              {cart.length > 0 && (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    {(['delivery', 'pickup'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setOrderType(t)}
                        className={`flex-1 py-2 rounded-xl text-xs font-black capitalize border ${
                          orderType === t
                            ? 'bg-[#111111] text-white border-[#111111]'
                            : 'border-vanillaCreamDark'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>

                  {orderType === 'delivery' && (
                    <input
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Delivery Address in Yaoundé"
                      className="w-full border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
                    />
                  )}

                  <input
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="Phone (+237...)"
                    className="w-full border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
                  />

                  <div className="flex gap-2">
                    {(['mtn-momo', 'orange-money'] as const).map((pm) => (
                      <button
                        key={pm}
                        onClick={() => setPaymentMethod(pm)}
                        className={`flex-1 py-2 rounded-xl text-xs font-black border ${
                          paymentMethod === pm
                            ? 'bg-butterYellowLight border-butterYellow'
                            : 'border-vanillaCreamDark'
                        }`}
                      >
                        {pm === 'mtn-momo' ? 'MTN MoMo' : 'Orange Money'}
                      </button>
                    ))}
                  </div>

                  {checkoutError && (
                    <p className="text-xs font-bold text-red-600 bg-red-50 p-2.5 rounded-xl">
                      {checkoutError}
                    </p>
                  )}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <div className="pt-4 border-t border-vanillaCreamDark mt-4">
                <div className="flex justify-between text-xs mb-1">
                  <span>Subtotal</span>
                  <span className="font-bold">{formatXAF(cartSubtotal)}</span>
                </div>
                <div className="flex justify-between text-xs mb-3">
                  <span>Delivery Fee</span>
                  <span className="font-bold">{formatXAF(deliveryFee)}</span>
                </div>
                <button
                  disabled={placingOrder}
                  onClick={handleCheckout}
                  className="w-full bg-strawberryPink hover:bg-strawberryPinkDark text-white py-3.5 rounded-xl text-xs font-black shadow-sm disabled:opacity-60"
                >
                  {placingOrder ? 'Placing Order...' : `Place Order • ${formatXAF(grandTotal)}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Login Modal */}
      {loginOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleLogin}
            className="bg-white rounded-3xl max-w-sm w-full p-6 border border-vanillaCreamDark space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">Sign In</h3>
              <button type="button" onClick={() => setLoginOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            {loginError && <p className="text-xs font-bold text-red-600">{loginError}</p>}
            <input
              type="email"
              required
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              placeholder="Email"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2.5 text-xs font-semibold"
            />
            <input
              type="password"
              required
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Password"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2.5 text-xs font-semibold"
            />
            <button
              type="submit"
              className="w-full bg-[#111111] text-white py-3 rounded-xl text-xs font-black"
            >
              Sign In
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

