'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { io } from 'socket.io-client';
import { ArrowLeft, ShieldCheck, Trash2, RefreshCw, Star, LogOut, Sparkles, Plus, X, Edit3 } from 'lucide-react';
import {
  resolveOfferDetails,
  type Order,
  type OrderStatus,
  type MenuItem,
  type ProductReview,
} from '@best-cream/shared';
import { API_URL, formatXAF } from '@/lib/api';

const ADMIN_TOKEN_KEY = 'bestcream_admin_token';

const STATUS_FLOW: OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready',
  'out-for-delivery',
  'completed',
];

export default function AdminPortalPage() {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState('admin@bestcream.com');
  const [pin, setPin] = useState('');
  const [authError, setAuthError] = useState('');

  const [tab, setTab] = useState<'orders' | 'menu' | 'reviews'>('orders');
  const [orders, setOrders] = useState<Order[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [reviews, setReviews] = useState<(ProductReview & { productName?: string })[]>([]);
  const [loading, setLoading] = useState(false);

  // Special Offer create/edit modal state
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [editingOfferItem, setEditingOfferItem] = useState<MenuItem | null>(null);
  const [offerForm, setOfferForm] = useState({
    name: '',
    flavor: '',
    category: 'special-offer' as MenuItem['category'],
    description: '',
    price: '',
    originalPrice: '',
    discountPercent: '',
    offerTag: '',
    isSpecialOffer: true,
    imageUrl: '',
  });
  const [savingOffer, setSavingOffer] = useState(false);

  const fetchData = useCallback(async (authToken: string) => {
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${authToken}` };
      const [ordRes, menuRes, revRes] = await Promise.all([
        fetch(`${API_URL}/api/orders`, { headers }),
        fetch(`${API_URL}/api/menu`, { headers }),
        fetch(`${API_URL}/api/reviews`, { headers }),
      ]);
      const [ordJson, menuJson, revJson] = await Promise.all([
        ordRes.json(),
        menuRes.json(),
        revRes.json(),
      ]);
      if (ordJson.success) setOrders(ordJson.data || []);
      if (menuJson.success) setMenuItems(menuJson.data || []);
      if (revJson.success) setReviews(revJson.data || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(ADMIN_TOKEN_KEY);
      if (saved) setToken(saved);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    fetchData(token);
    const socket = io(API_URL, {
      transports: ['websocket'],
      auth: { token },
    });
    socket.on('orders:updated', (allOrders: Order[]) => {
      if (Array.isArray(allOrders)) setOrders(allOrders);
    });
    socket.on('order:created', (newOrder: Order) => {
      setOrders((prev) => (prev.some((o) => o.id === newOrder.id) ? prev : [newOrder, ...prev]));
    });
    socket.on('order:status_updated', (updated: Order) => {
      setOrders((prev) =>
        prev.some((o) => o.id === updated.id)
          ? prev.map((o) => (o.id === updated.id ? updated : o))
          : [updated, ...prev]
      );
    });
    socket.on('menu:updated', (updatedMenu: MenuItem[]) => {
      if (Array.isArray(updatedMenu)) setMenuItems(updatedMenu);
    });
    return () => {
      socket.disconnect();
    };
  }, [token, fetchData]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch(`${API_URL}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, pin, password: pin }),
      });
      const json = await res.json();
      if (json.success && (json.data?.token || json.data?.access_token)) {
        const nextToken = json.data.token || json.data.access_token;
        setToken(nextToken);
        try {
          sessionStorage.setItem(ADMIN_TOKEN_KEY, nextToken);
        } catch {
          // ignore
        }
      } else {
        setAuthError(json.message || 'Invalid admin credentials');
      }
    } catch {
      setAuthError('Cannot reach backend server');
    }
  };

  const handleLogout = () => {
    setToken(null);
    try {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    } catch {
      // ignore
    }
  };

  const updateOrderStatus = async (orderId: string, status: OrderStatus) => {
    if (!token) return;
    const res = await fetch(`${API_URL}/api/orders/${orderId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status }),
    });
    const json = await res.json();
    if (json.success && json.data) {
      setOrders((prev) => prev.map((o) => (o.id === orderId ? json.data : o)));
    }
  };

  const toggleStock = async (item: MenuItem) => {
    if (!token) return;
    const res = await fetch(`${API_URL}/api/menu/${item.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ inStock: !item.inStock }),
    });
    const json = await res.json();
    if (json.success && json.data) {
      setMenuItems((prev) => prev.map((m) => (m.id === item.id ? json.data : m)));
    }
  };

  const deleteReview = async (id: string) => {
    if (!token) return;
    const res = await fetch(`${API_URL}/api/reviews/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (json.success) {
      setReviews((prev) => prev.filter((r) => r.id !== id));
    }
  };

  const openNewOfferModal = () => {
    setEditingOfferItem(null);
    setOfferForm({
      name: '',
      flavor: '',
      category: 'special-offer',
      description: '',
      price: '',
      originalPrice: '',
      discountPercent: '',
      offerTag: 'Special Offer',
      isSpecialOffer: true,
      imageUrl: '',
    });
    setOfferModalOpen(true);
  };

  const openEditOfferModal = (item: MenuItem) => {
    setEditingOfferItem(item);
    setOfferForm({
      name: item.name,
      flavor: item.flavor,
      category: item.category,
      description: item.description || '',
      price: String(item.price),
      originalPrice: item.originalPrice !== undefined ? String(item.originalPrice) : '',
      discountPercent: item.discountPercent !== undefined ? String(item.discountPercent) : '',
      offerTag: item.offerTag || 'Special Offer',
      isSpecialOffer: true,
      imageUrl: item.imageUrl || '',
    });
    setOfferModalOpen(true);
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !offerForm.name.trim() || !offerForm.flavor.trim() || !offerForm.price.trim()) return;
    setSavingOffer(true);
    try {
      const payload = {
        name: offerForm.name.trim(),
        flavor: offerForm.flavor.trim(),
        category: offerForm.category,
        description: offerForm.description.trim() || undefined,
        price: Number(offerForm.price),
        originalPrice: offerForm.originalPrice.trim() ? Number(offerForm.originalPrice) : null,
        discountPercent: offerForm.discountPercent.trim() ? Number(offerForm.discountPercent) : null,
        offerTag: offerForm.offerTag.trim() || undefined,
        isSpecialOffer: offerForm.isSpecialOffer || offerForm.category === 'special-offer',
        imageUrl: offerForm.imageUrl.trim() || undefined,
      };
      const url = editingOfferItem
        ? `${API_URL}/api/menu/${editingOfferItem.id}`
        : `${API_URL}/api/menu`;
      const method = editingOfferItem ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (json.success && json.data) {
        setMenuItems((prev) =>
          editingOfferItem
            ? prev.map((m) => (m.id === editingOfferItem.id ? json.data : m))
            : [...prev, json.data]
        );
        setOfferModalOpen(false);
      }
    } finally {
      setSavingOffer(false);
    }
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-creamBg flex items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="bg-white rounded-3xl max-w-sm w-full p-6 border border-vanillaCreamDark shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-butterYellow" />
            <h1 className="text-lg font-black">Admin & Staff Portal</h1>
          </div>
          {authError && <p className="text-xs font-bold text-red-600">{authError}</p>}
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@bestcream.com"
            className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2.5 text-xs font-semibold"
          />
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Admin PIN or Password (e.g. 1234)"
            className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2.5 text-xs font-semibold"
          />
          <button
            type="submit"
            className="w-full bg-[#111111] text-white py-3 rounded-xl text-xs font-black"
          >
            Sign In to Admin
          </button>
          <Link href="/" className="block text-center text-xs font-bold text-chocolateBrownMuted">
            ← Back to Storefront
          </Link>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-creamBg">
      <header className="bg-white border-b border-vanillaCreamDark px-6 py-4">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/" className="p-2 rounded-xl border border-vanillaCreamDark hover:bg-hoverSurface">
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <h1 className="text-lg font-black">Best Cream Admin Portal</h1>
          </div>

          <div className="flex items-center gap-2">
            {(['orders', 'menu', 'reviews'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`px-3.5 py-2 rounded-xl text-xs font-black capitalize ${
                  tab === t ? 'bg-chocolateBrown text-white' : 'bg-creamBg text-chocolateBrown hover:bg-hoverSurface'
                }`}
              >
                {t}
              </button>
            ))}
            <button
              onClick={() => fetchData(token)}
              className="p-2 rounded-xl border border-vanillaCreamDark hover:bg-hoverSurface"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-xl border border-vanillaCreamDark text-red-600 hover:bg-red-50"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-6">
        {tab === 'orders' && (
          <div className="space-y-4">
            {orders.map((ord) => (
              <div key={ord.id} className="bg-white rounded-2xl p-5 border border-vanillaCreamDark shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <span className="font-black text-sm">{ord.id}</span>
                    <span className="ml-2 text-xs font-bold text-chocolateBrownMuted">
                      {ord.customerName} • {ord.phoneNumber}
                    </span>
                  </div>
                  <span className="font-black text-sm">{formatXAF(ord.totalAmount)}</span>
                </div>
                <div className="space-y-1 mb-3 text-xs text-chocolateBrownLight">
                  {ord.items.map((it, idx) => (
                    <div key={idx}>
                      {it.quantity}× {it.name}
                      {it.servingStyle ? ` [${it.servingStyle}]` : ''}
                      {it.sizeOption ? ` [${it.sizeOption}]` : ''}
                      {it.pancakeStyle ? ` [${it.pancakeStyle}]` : ''}
                      {it.selectedToppings?.length
                        ? ` + ${it.selectedToppings.map((tp) => tp.name).join(', ')}`
                        : ''}
                      {it.specialNotes ? ` — 📝 ${it.specialNotes}` : ''}
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {STATUS_FLOW.map((st) => (
                    <button
                      key={st}
                      onClick={() => updateOrderStatus(ord.id, st)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black capitalize border ${
                        ord.status === st
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : 'bg-creamBg border-vanillaCreamDark text-chocolateBrown'
                      }`}
                    >
                      {st.replace(/-/g, ' ')}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'menu' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black">Menu & Special Offers</h2>
                <p className="text-xs text-chocolateBrownMuted">
                  Create or edit special offers; changes sync live to mobile & web customers.
                </p>
              </div>
              <button
                onClick={openNewOfferModal}
                className="inline-flex items-center gap-1.5 bg-[#111111] text-white px-4 py-2.5 rounded-xl text-xs font-black"
              >
                <Plus className="w-4 h-4" />
                New Special Offer
              </button>
            </div>

            {menuItems.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-vanillaCreamDark text-center text-sm text-chocolateBrownMuted">
                No live products found yet. Click &ldquo;New Special Offer&rdquo; to create your first item.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {menuItems.map((item) => {
                  const offer = resolveOfferDetails(item);
                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-2xl p-4 border border-vanillaCreamDark flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-black text-sm">{item.name}</p>
                            <p className="text-xs text-chocolateBrownMuted">{item.flavor}</p>
                          </div>
                          {offer.isOffer && (
                            <span className="inline-flex items-center gap-1 bg-butterYellow px-2 py-0.5 rounded-full text-[10px] font-black text-[#111111]">
                              <Sparkles className="w-3 h-3" />
                              {offer.badgeText}
                            </span>
                          )}
                        </div>
                        {item.description && (
                          <p className="text-xs text-chocolateBrownLight mt-2 line-clamp-2">{item.description}</p>
                        )}
                        <div className="flex items-baseline gap-2 mt-2">
                          <span className="text-sm font-black">{formatXAF(offer.offerPrice)}</span>
                          {offer.originalPrice && offer.originalPrice > offer.offerPrice && (
                            <span className="text-xs text-chocolateBrownMuted line-through">
                              {formatXAF(offer.originalPrice)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-vanillaCreamDark gap-2">
                        <button
                          onClick={() => openEditOfferModal(item)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-black bg-butterYellowLight border border-butterYellow text-chocolateBrown"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          {offer.isOffer ? 'Edit Offer' : 'Make Offer'}
                        </button>
                        <button
                          onClick={() => toggleStock(item)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black ${
                            item.inStock
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          {item.inStock ? 'In Stock' : 'Sold Out'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'reviews' && (
          <div className="space-y-3">
            {reviews.length === 0 ? (
              <p className="text-sm text-chocolateBrownMuted text-center py-10">No reviews yet.</p>
            ) : (
              reviews.map((rev) => (
                <div
                  key={rev.id}
                  className="bg-white rounded-2xl p-4 border border-vanillaCreamDark flex items-start justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-black text-xs">{rev.productName || rev.productId}</span>
                      <span className="inline-flex items-center gap-0.5 text-amber-500 text-xs font-black">
                        <Star className="w-3.5 h-3.5 fill-amber-400" />
                        {rev.rating}
                      </span>
                      <span className="text-[11px] text-chocolateBrownMuted">by {rev.userName}</span>
                    </div>
                    <p className="text-xs text-chocolateBrownLight">{rev.comment}</p>
                  </div>
                  <button
                    onClick={() => deleteReview(rev.id)}
                    className="p-2 rounded-xl bg-red-50 text-red-600 border border-red-200"
                    title="Delete review"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </main>

      {offerModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveOffer}
            className="bg-white rounded-3xl max-w-md w-full p-6 border border-vanillaCreamDark shadow-xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" />
                {editingOfferItem ? 'Edit Special Offer' : 'Create Special Offer'}
              </h3>
              <button type="button" onClick={() => setOfferModalOpen(false)} className="p-1.5 rounded-lg hover:bg-creamBg">
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              required
              value={offerForm.name}
              onChange={(e) => setOfferForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="Offer Title (e.g. Weekend Combo Delight)"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2 text-xs font-semibold"
            />
            <input
              required
              value={offerForm.flavor}
              onChange={(e) => setOfferForm((p) => ({ ...p, flavor: e.target.value }))}
              placeholder="Flavor / Subtitle (e.g. 2 Scoops + Fluffy Pancakes)"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2 text-xs font-semibold"
            />
            <textarea
              rows={2}
              value={offerForm.description}
              onChange={(e) => setOfferForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Offer Description (e.g. Enjoy 20% off with warm chocolate drizzle)"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2 text-xs font-semibold"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                value={offerForm.originalPrice}
                onChange={(e) => {
                  const orig = e.target.value.replace(/[^0-9]/g, '');
                  setOfferForm((p) => {
                    const pct = Number(p.discountPercent);
                    const nextPrice =
                      Number(orig) > 0 && pct > 0 && pct < 100
                        ? String(Math.round(Number(orig) * (1 - pct / 100)))
                        : p.price;
                    return { ...p, originalPrice: orig, price: nextPrice };
                  });
                }}
                placeholder="Original (XAF)"
                className="border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
              />
              <input
                value={offerForm.discountPercent}
                onChange={(e) => {
                  const pct = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
                  setOfferForm((p) => {
                    const orig = Number(p.originalPrice) || Number(p.price);
                    const pctNum = Number(pct);
                    const nextPrice =
                      orig > 0 && pctNum > 0 && pctNum < 100
                        ? String(Math.round(orig * (1 - pctNum / 100)))
                        : p.price;
                    return {
                      ...p,
                      discountPercent: pct,
                      originalPrice: !p.originalPrice && p.price ? p.price : p.originalPrice,
                      price: nextPrice,
                      offerTag: pctNum > 0 ? `${pctNum}% OFF` : p.offerTag,
                    };
                  });
                }}
                placeholder="Discount %"
                className="border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
              />
              <input
                required
                value={offerForm.price}
                onChange={(e) => setOfferForm((p) => ({ ...p, price: e.target.value.replace(/[^0-9]/g, '') }))}
                placeholder="Offer Price *"
                className="border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={offerForm.offerTag}
                onChange={(e) => setOfferForm((p) => ({ ...p, offerTag: e.target.value }))}
                placeholder="Offer Tag (e.g. 20% OFF)"
                className="border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold"
              />
              <select
                value={offerForm.category}
                onChange={(e) => setOfferForm((p) => ({ ...p, category: e.target.value as MenuItem['category'] }))}
                className="border border-vanillaCreamDark rounded-xl px-3 py-2 text-xs font-semibold bg-white"
              >
                <option value="special-offer">Special Offer</option>
                <option value="combo">Combo</option>
                <option value="ice-cream">Ice Cream</option>
                <option value="pancake">Pancake</option>
                <option value="drink">Drink</option>
                <option value="topping">Topping</option>
              </select>
            </div>
            <input
              value={offerForm.imageUrl}
              onChange={(e) => setOfferForm((p) => ({ ...p, imageUrl: e.target.value }))}
              placeholder="Image URL (optional)"
              className="w-full border border-vanillaCreamDark rounded-xl px-3.5 py-2 text-xs font-semibold"
            />
            <label className="flex items-center gap-2 text-xs font-bold text-chocolateBrown">
              <input
                type="checkbox"
                checked={offerForm.isSpecialOffer}
                onChange={(e) => setOfferForm((p) => ({ ...p, isSpecialOffer: e.target.checked }))}
              />
              Show in Special Offers / Deals
            </label>

            <button
              type="submit"
              disabled={savingOffer}
              className="w-full bg-[#111111] text-white py-3 rounded-xl text-xs font-black disabled:opacity-60"
            >
              {savingOffer ? 'Saving…' : editingOfferItem ? 'Save Offer Changes' : 'Publish Special Offer'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

