/**
 * AdminScreen.tsx
 * Best Cream — Admin Dashboard
 *
 * Two main tabs:
 *   1. Orders   — live order management (approve / receive / delete)
 *   2. Products — full menu management (add / edit / delete ice creams,
 *                 pancakes, combos and their prices)
 *
 * Auto-polls orders every 15s. PIN-protected entry (default 1234).
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  FlatList,
  TouchableOpacity,
  TextInput,
  Image,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Switch,
  Platform,
  Linking,
  StatusBar as RNStatusBar,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import tw from '../theme/tailwind';
import { COLORS } from '../theme/colors';
import { Order, OrderStatus, MenuItem, ProductReview, SalesAnalytics, SalesStatistics, SalesChartDataPoint, AdminNotification, DailyMenu, DailyMenuItemOverride, PaymentTransaction, CustomerRecord, BusinessSettings, resolveOfferDetails } from '@best-cream/shared';
import YaoundeMapView from '../components/YaoundeMapView';
import { useLanguage } from '../context/LanguageContext';
import LanguageSelector from '../components/LanguageSelector';
import { onSocketEvent } from '../lib/socket';

// ─── Types ───────────────────────────────────────────────────────────────────

interface AdminScreenProps {
  apiUrl: string;
  adminName: string;
  authToken?: string;
  onLogout: () => void;
}

type FilterTab = 'all' | 'pending' | 'accepted' | 'preparing' | 'ready' | 'out-for-delivery' | 'completed' | 'rejected';
type AdminTab = 'overview' | 'orders' | 'products' | 'daily-menu' | 'payments' | 'customers' | 'settings';
type CategoryFilter = 'all' | 'ice-cream' | 'pancake' | 'topping' | 'drink' | 'special-offer' | 'combo';
type ProductStatusFilter = 'all' | 'active' | 'inactive' | 'archived';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function statusColor(status: Order['status']): {
  bg: object;
  border: object;
  text: object;
  icon: string;
  iconColor: string;
  label: string;
} {
  switch (status) {
    case 'accepted':
      return { bg: tw`bg-pistachioGreenLight`, border: tw`border-pistachioGreen`, text: tw`text-green-800`, icon: 'checkmark-circle-sharp', iconColor: COLORS.pistachioGreen, label: 'Accepted' };
    case 'preparing':
      return { bg: tw`bg-orange-50`, border: tw`border-orange-300`, text: tw`text-orange-800`, icon: 'flame-outline', iconColor: '#EA580C', label: 'Preparing' };
    case 'ready':
      return { bg: tw`bg-blue-50`, border: tw`border-blue-300`, text: tw`text-blue-800`, icon: 'bag-check-outline', iconColor: '#2563EB', label: 'Ready' };
    case 'out-for-delivery':
      return { bg: tw`bg-purple-50`, border: tw`border-purple-300`, text: tw`text-purple-800`, icon: 'bicycle-outline', iconColor: '#7C3AED', label: 'Out for Delivery' };
    case 'completed':
      return { bg: tw`bg-emerald-50`, border: tw`border-emerald-300`, text: tw`text-emerald-800`, icon: 'checkmark-done-circle', iconColor: '#059669', label: 'Completed' };
    case 'rejected':
      return { bg: tw`bg-red-50`, border: tw`border-red-300`, text: tw`text-red-700`, icon: 'close-circle-outline', iconColor: '#DC2626', label: 'Rejected' };
    case 'cancelled':
      return { bg: tw`bg-gray-100`, border: tw`border-gray-300`, text: tw`text-gray-600`, icon: 'ban-outline', iconColor: '#6B7280', label: 'Cancelled' };
    default: // 'pending'
      return { bg: tw`bg-butterYellowLight`, border: tw`border-butterYellow`, text: tw`text-amber-800`, icon: 'time-outline', iconColor: '#B45309', label: 'Pending' };
  }
}

function categoryLabel(category: MenuItem['category'], t: (k: any) => string): string {
  if (category === 'ice-cream') return t('adminCategoryIceCream');
  if (category === 'pancake') return t('adminCategoryPancake');
  if (category === 'topping') return 'Topping';
  if (category === 'drink') return 'Drink';
  if (category === 'special-offer') return 'Special Offer';
  return t('adminCategoryCombo');
}

function categoryEmoji(category: MenuItem['category']): string {
  if (category === 'ice-cream') return '🍦';
  if (category === 'pancake') return '🥞';
  if (category === 'topping') return '🍓';
  if (category === 'drink') return '🥤';
  if (category === 'special-offer') return '⭐';
  return '✨';
}

// ─── External Maps Helper ─────────────────────────────────────────────────────

function openExternalMaps(lat?: number, lon?: number, address?: string) {
  if (lat && lon) {
    const url = Platform.select({
      ios: `maps:0,0?q=${encodeURIComponent(address || 'Customer Location')}&ll=${lat},${lon}`,
      android: `geo:${lat},${lon}?q=${lat},${lon}(${encodeURIComponent(address || 'Customer Location')})`,
      default: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,
    });
    Linking.openURL(url).catch(() => {
      Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`);
    });
  } else if (address) {
    const encoded = encodeURIComponent(`${address}, Yaoundé, Cameroon`);
    Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encoded}`);
  } else {
    Linking.openURL('https://www.google.com/maps/search/?api=1&query=Yaounde+Cameroon');
  }
}

// ─── Order Card ───────────────────────────────────────────────────────────────

interface OrderCardProps {
  order: Order;
  onUpdateStatus: (id: string, status: OrderStatus) => void;
  onDelete: (id: string) => void;
  onViewDetails: (order: Order) => void;
  loading: boolean;
}

function OrderCard({ order, onUpdateStatus, onDelete, onViewDetails, loading }: OrderCardProps) {
  const [showMap, setShowMap] = useState(false);
  const sc = statusColor(order.status);
  const s = order.status;
  const customerName = order.customerName || 'Customer';

  // Next logical action for this order
  const nextAction: { status: OrderStatus; label: string; icon: string; color: string } | null = (() => {
    switch (s) {
      case 'pending':   return { status: 'accepted',         label: 'Accept',         icon: 'checkmark-circle',  color: COLORS.pistachioGreen };
      case 'accepted':  return { status: 'preparing',        label: 'Start Preparing', icon: 'flame-outline',    color: '#EA580C' };
      case 'preparing': return { status: 'ready',            label: 'Mark Ready',      icon: 'bag-check-outline', color: '#2563EB' };
      case 'ready':     return order.deliveryAddress
                               ? { status: 'out-for-delivery', label: 'Out for Delivery', icon: 'bicycle-outline', color: '#7C3AED' }
                               : { status: 'completed',        label: 'Mark Completed',   icon: 'checkmark-done-circle', color: '#059669' };
      case 'out-for-delivery': return { status: 'completed', label: 'Mark Delivered', icon: 'checkmark-done-circle', color: '#059669' };
      default: return null;
    }
  })();

  const accentColor = s === 'pending' ? tw`bg-butterYellow`
    : s === 'accepted'  ? tw`bg-pistachioGreen`
    : s === 'preparing' ? tw`bg-orange-400`
    : s === 'ready'     ? tw`bg-blue-400`
    : s === 'out-for-delivery' ? tw`bg-purple-400`
    : s === 'completed' ? tw`bg-emerald-400`
    : tw`bg-red-300`;

  return (
    <View
      style={[
        tw`bg-white rounded-2xl mb-4 border border-vanillaCreamDark overflow-hidden`,
        { shadowColor: COLORS.cardShadow, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 1, shadowRadius: 6, elevation: 3 },
      ]}
    >
      {/* Coloured top accent bar */}
      <View style={[tw`h-1.5 w-full`, accentColor]} />

      <View style={tw`p-4`}>
        {/* ── Header Row ── */}
        <View style={tw`flex-row justify-between items-start mb-2`}>
          <TouchableOpacity onPress={() => onViewDetails(order)} style={tw`flex-1 mr-2`} activeOpacity={0.7}>
            <View style={tw`flex-row items-center gap-1.5`}>
              <Text style={tw`text-sm font-black text-chocolateBrown`}>
                {order.id}
              </Text>
              <Ionicons name="information-circle-outline" size={14} color={COLORS.strawberryPink} />
            </View>
            <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
              {formatDate(order.createdAt)} · {formatTime(order.createdAt)}
            </Text>
          </TouchableOpacity>

          <View style={tw`flex-row items-center gap-2`}>
            <View
              style={[
                tw`flex-row items-center gap-1 px-2.5 py-1 rounded-xl border`,
                sc.bg,
                sc.border,
              ]}
            >
              <Ionicons name={sc.icon as any} size={13} color={sc.iconColor} />
              <Text style={[tw`text-xs font-black`, sc.text]}>{sc.label}</Text>
            </View>

            <TouchableOpacity
              style={tw`w-7 h-7 rounded-lg bg-red-100 border border-red-300 items-center justify-center`}
              onPress={() => onDelete(order.id)}
              activeOpacity={0.7}
            >
              <Ionicons name="trash-outline" size={14} color="#DC2626" />
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Customer Name & Phone Number Row ── */}
        <View style={tw`flex-row items-center justify-between mb-2 pb-2 border-b border-vanillaCreamDark/60`}>
          <View style={tw`flex-row items-center gap-1.5 flex-1 mr-2`}>
            <Ionicons name="person-circle-outline" size={16} color={COLORS.chocolateBrownMuted} />
            <Text style={tw`text-xs font-bold text-chocolateBrown`} numberOfLines={1}>
              {customerName}
            </Text>
          </View>
          <View style={tw`flex-row items-center gap-1`}>
            <Ionicons name="call-outline" size={13} color={COLORS.chocolateBrownMuted} />
            <Text style={tw`text-xs font-semibold text-chocolateBrownMuted`}>
              {order.phoneNumber}
            </Text>
          </View>
        </View>

        {/* ── Payment method & Fulfillment method pill ── */}
        <View style={tw`flex-row items-center justify-between mb-2.5`}>
          <View style={tw`bg-vanillaCream px-2.5 py-1 rounded-full border border-vanillaCreamDark flex-row items-center gap-1.5`}>
            <Text style={tw`text-xs`}>
              {order.paymentMethod === 'mtn-momo' ? '📱' : '🟠'}
            </Text>
            <Text style={tw`text-xs font-bold text-chocolateBrown`}>
              {order.paymentMethod === 'mtn-momo' ? 'MTN MoMo' : 'Orange Money'}
            </Text>
            <Text style={[tw`text-[10px] font-black`, order.paymentStatus === 'paid' ? tw`text-emerald-700` : tw`text-amber-700`]}>
              · {order.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
            </Text>
          </View>

          {/* Fulfillment type badge */}
          <View style={tw`flex-row items-center gap-1 bg-white px-2.5 py-1 rounded-full border border-vanillaCreamDark`}>
            <Text style={tw`text-xs`}>{order.deliveryAddress ? '🛵' : '🏬'}</Text>
            <Text style={tw`text-[11px] font-bold text-chocolateBrown`}>
              {order.deliveryAddress ? 'Delivery' : 'Store Pickup'}
            </Text>
          </View>
        </View>

        {/* ── Customer Location Banner & Map ── */}
        <View style={tw`mb-3 bg-vanillaCream/70 rounded-2xl p-2.5 border border-vanillaCreamDark`}>
          <View style={tw`flex-row items-center justify-between mb-1.5`}>
            <View style={tw`flex-row items-center gap-1.5 flex-1 mr-2`}>
              <View style={tw`w-6 h-6 rounded-full bg-strawberryPink/15 items-center justify-center`}>
                <Ionicons name="location" size={13} color={COLORS.strawberryPink} />
              </View>
              <Text style={tw`text-[11px] font-black text-chocolateBrown uppercase tracking-wider`}>
                {order.deliveryAddress && !order.deliveryAddress.toLowerCase().includes('pickup') ? 'Customer Location' : 'Fulfillment'}
              </Text>
            </View>
            {order.distanceKm !== undefined && order.distanceKm > 0 ? (
              <View style={tw`bg-strawberryPinkLight px-2 py-0.5 rounded-full border border-strawberryPink/30`}>
                <Text style={tw`text-[10px] font-black text-strawberryPink`}>
                  📍 {order.distanceKm.toFixed(1)} km away
                </Text>
              </View>
            ) : null}
          </View>

          {/* Address Text */}
          <Text style={tw`text-xs font-bold text-chocolateBrown pl-7 pr-1 mb-2`} numberOfLines={2}>
            {order.deliveryAddress || 'Pickup in-store (Yaoundé Centre-ville, Main Store)'}
          </Text>

          {/* Action buttons row: View Map + Open GPS Navigation */}
          <View style={tw`flex-row items-center gap-2 pl-7`}>
            <TouchableOpacity
              style={tw`flex-row items-center gap-1 bg-white px-2.5 py-1.5 rounded-xl border border-vanillaCreamDark shadow-sm`}
              onPress={() => setShowMap(!showMap)}
              activeOpacity={0.8}
            >
              <Ionicons name={showMap ? 'chevron-up' : 'map-outline'} size={12} color={COLORS.chocolateBrown} />
              <Text style={tw`text-[11px] font-bold text-chocolateBrown`}>
                {showMap ? 'Hide Map' : 'View Map'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={tw`flex-row items-center gap-1 bg-white px-2.5 py-1.5 rounded-xl border border-vanillaCreamDark shadow-sm`}
              onPress={() => openExternalMaps(order.latitude, order.longitude, order.deliveryAddress)}
              activeOpacity={0.8}
            >
              <Ionicons name="navigate-outline" size={12} color={COLORS.strawberryPink} />
              <Text style={tw`text-[11px] font-black text-strawberryPink`}>
                Open GPS
              </Text>
            </TouchableOpacity>

            {order.latitude && order.longitude ? (
              <View style={tw`bg-white/80 px-2 py-1 rounded-lg border border-vanillaCreamDark/60`}>
                <Text style={tw`text-[9px] font-semibold text-chocolateBrownMuted`}>
                  {order.latitude.toFixed(3)}, {order.longitude.toFixed(3)}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Interactive Yaounde Map */}
          {showMap && (
            <View style={tw`mt-2.5 rounded-xl overflow-hidden border border-vanillaCreamDark`}>
              <YaoundeMapView
                userLatitude={order.latitude}
                userLongitude={order.longitude}
                userAddress={order.deliveryAddress || 'Customer Location'}
                height={140}
              />
            </View>
          )}
        </View>

        {/* ── Order items ── */}
        <View style={tw`bg-vanillaCream rounded-xl px-3 py-2.5 gap-2 mb-2`}>
          {order.items.map((item, idx) => (
            <View key={idx}>
              <View style={tw`flex-row items-center`}>
                <Text style={tw`text-xs font-black text-strawberryPink w-7`}>{item.quantity}×</Text>
                <View style={tw`flex-1`}>
                  <Text style={tw`text-xs font-bold text-chocolateBrown`}>{item.name}</Text>
                  {item.flavor ? (
                    <Text style={tw`text-xs text-chocolateBrownMuted`}>{item.flavor}</Text>
                  ) : null}
                </View>
                <Text style={tw`text-xs font-black text-chocolateBrown`}>
                  {(item.price * item.quantity).toLocaleString()} XAF
                </Text>
              </View>
              {/* Customization tags */}
              {(item.servingStyle || item.sizeOption || item.pancakeStyle || (item.selectedToppings && item.selectedToppings.length > 0)) && (
                <View style={tw`ml-7 flex-row flex-wrap gap-1 mt-0.5`}>
                  {item.servingStyle && (
                    <View style={tw`bg-strawberryPinkLight px-2 py-0.5 rounded-md`}>
                      <Text style={tw`text-[9px] font-bold text-strawberryPink`}>
                        {item.servingStyle}
                      </Text>
                    </View>
                  )}
                  {item.sizeOption && (
                    <View style={tw`bg-vanillaCreamDark px-2 py-0.5 rounded-md`}>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>
                        {item.sizeOption}
                      </Text>
                    </View>
                  )}
                  {item.pancakeStyle && (
                    <View style={tw`bg-vanillaCreamDark px-2 py-0.5 rounded-md`}>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>
                        {item.pancakeStyle}
                      </Text>
                    </View>
                  )}
                  {item.selectedToppings && item.selectedToppings.map((topping, ti) => (
                    <View key={ti} style={tw`bg-butterYellowLight px-2 py-0.5 rounded-md`}>
                      <Text style={tw`text-[9px] text-amber-800`}>
                        + {topping.name}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
              {/* Special notes */}
              {item.specialNotes && (
                <View style={tw`ml-7 mt-1 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg`}>
                  <Text style={tw`text-[10px] font-bold text-red-700`}>
                    📝 {item.specialNotes}
                  </Text>
                </View>
              )}
            </View>
          ))}
        </View>

        {/* ── Tap to view details link ── */}
        <TouchableOpacity
          onPress={() => onViewDetails(order)}
          style={tw`flex-row items-center justify-between bg-vanillaCream/70 px-3 py-1.5 rounded-xl border border-vanillaCreamDark mb-3`}
          activeOpacity={0.7}
        >
          <Text style={tw`text-[11px] font-bold text-strawberryPink`}>
            Tap to view complete details & history ➔
          </Text>
          <Ionicons name="chevron-forward" size={13} color={COLORS.strawberryPink} />
        </TouchableOpacity>

        {/* ── Footer: total + action buttons ── */}
        <View style={tw`flex-row justify-between items-center`}>
          <View>
            <Text style={tw`text-xs text-chocolateBrownMuted`}>Total</Text>
            <Text style={tw`text-lg font-black text-chocolateBrown`}>
              {order.totalAmount.toLocaleString()} XAF
            </Text>
          </View>

          <View style={tw`flex-row gap-2`}>
            {/* Reject/Cancel for pending or accepted */}
            {(s === 'pending' || s === 'accepted') && (
              <TouchableOpacity
                style={tw`flex-row items-center gap-1 bg-red-50 border border-red-300 px-3 py-2 rounded-xl`}
                onPress={() => onUpdateStatus(order.id, s === 'pending' ? 'rejected' : 'cancelled')}
                disabled={loading}
                activeOpacity={0.8}
              >
                <Ionicons name="close-circle-outline" size={15} color="#DC2626" />
                <Text style={tw`text-xs font-black text-red-600`}>{s === 'pending' ? 'Reject' : 'Cancel'}</Text>
              </TouchableOpacity>
            )}

            {/* Primary next-step action */}
            {nextAction && (
              <TouchableOpacity
                style={[tw`flex-row items-center gap-1.5 px-4 py-2 rounded-xl`, { backgroundColor: nextAction.color }]}
                onPress={() => onUpdateStatus(order.id, nextAction.status)}
                disabled={loading}
                activeOpacity={0.8}
              >
                {loading ? (
                  <ActivityIndicator size="small" color={COLORS.white} />
                ) : (
                  <Ionicons name={nextAction.icon as any} size={15} color={COLORS.white} />
                )}
                <Text style={tw`text-xs font-black text-white`}>{nextAction.label}</Text>
              </TouchableOpacity>
            )}

            {/* Completed / Rejected / Cancelled — done badge */}
            {(s === 'completed' || s === 'rejected' || s === 'cancelled') && (
              <View style={[tw`flex-row items-center gap-1 px-4 py-2 rounded-xl border`, sc.bg, sc.border]}>
                <Ionicons name={sc.icon as any} size={15} color={sc.iconColor} />
                <Text style={[tw`text-xs font-black`, sc.text]}>{sc.label}</Text>
              </View>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}

// ─── Product Card (Admin) ─────────────────────────────────────────────────────

interface ProductCardProps {
  item: MenuItem;
  onEdit: (item: MenuItem) => void;
  onMakeOffer: (item: MenuItem) => void;
  onDelete: (id: string) => void;
  onToggleStock: (item: MenuItem) => void;
  onToggleActive: (item: MenuItem) => void;
  onToggleArchive: (item: MenuItem) => void;
}

function ProductCard({
  item,
  onEdit,
  onMakeOffer,
  onDelete,
  onToggleStock,
  onToggleActive,
  onToggleArchive,
}: ProductCardProps) {
  const { t } = useLanguage();
  const isActive = item.isActive !== false;
  const isArchived = !!item.isArchived;
  const offerInfo = resolveOfferDetails(item);

  return (
    <View
      style={[
        tw`bg-white rounded-2xl mb-3.5 border border-vanillaCreamDark overflow-hidden`,
        !isActive && tw`opacity-75 border-gray-300`,
        isArchived && tw`border-amber-300 bg-amber-50/20`,
        { shadowColor: COLORS.cardShadow, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 1, shadowRadius: 6, elevation: 2 },
      ]}
    >
      <View style={tw`flex-row`}>
        {/* Product image */}
        <View style={tw`w-28 h-28 bg-vanillaCreamDark relative`}>
          {item.imageUrl ? (
            <Image source={{ uri: item.imageUrl }} style={tw`w-full h-full`} resizeMode="cover" />
          ) : (
            <View style={tw`w-full h-full items-center justify-center`}>
              <Text style={tw`text-3xl`}>{categoryEmoji(item.category)}</Text>
            </View>
          )}

          {/* Badges on Image */}
          {item.isSpecialOffer && (
            <View style={tw`absolute top-1 left-1 bg-butterYellow px-1.5 py-0.5 rounded-md`}>
              <Text style={tw`text-[8px] font-black text-chocolateBrown`}>
                {item.offerTag || '★ Offer'}
              </Text>
            </View>
          )}

          {isArchived && (
            <View style={tw`absolute bottom-1 left-1 bg-amber-600 px-1.5 py-0.5 rounded-md`}>
              <Text style={tw`text-[8px] font-black text-white`}>📁 Archived</Text>
            </View>
          )}
        </View>

        {/* Details */}
        <View style={tw`flex-1 p-3 justify-between`}>
          <View>
            <View style={tw`flex-row items-center justify-between`}>
              <View style={tw`flex-row items-center gap-1 flex-1 mr-2`}>
                <Text style={tw`text-[11px]`}>{categoryEmoji(item.category)}</Text>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`} numberOfLines={1}>
                  {categoryLabel(item.category, t)}
                </Text>
              </View>
              <View style={tw`items-end`}>
                {offerInfo.isOffer && offerInfo.originalPrice && offerInfo.originalPrice > offerInfo.offerPrice ? (
                  <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted line-through`}>
                    {offerInfo.originalPrice.toLocaleString()} XAF
                  </Text>
                ) : null}
                <Text style={tw`text-sm font-black text-chocolateBrown`}>
                  {offerInfo.offerPrice.toLocaleString()} XAF
                </Text>
              </View>
            </View>

            <Text style={tw`text-sm font-black text-chocolateBrown mt-0.5`} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={tw`text-[11px] text-chocolateBrownLight`} numberOfLines={1}>
              {item.flavor}
            </Text>
            {item.description ? (
              <Text style={tw`text-[10px] text-chocolateBrownMuted mt-0.5`} numberOfLines={1}>
                {item.description}
              </Text>
            ) : null}

            {item.rating !== undefined && (
              <View style={tw`flex-row items-center gap-1 mt-0.5`}>
                <Ionicons name="star" size={10} color={COLORS.butterYellow} />
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>
                  {item.rating.toFixed(1)}
                </Text>
              </View>
            )}
          </View>

          {/* Action row */}
          <View style={tw`flex-row items-center justify-between mt-2 pt-1.5 border-t border-vanillaCreamDark/50`}>
            {/* Status pills: Stock & Active */}
            <View style={tw`flex-row items-center gap-1.5`}>
              {/* Active / Inactive switch */}
              <TouchableOpacity
                onPress={() => onToggleActive(item)}
                activeOpacity={0.7}
              >
                <View
                  style={[
                    tw`px-2 py-0.5 rounded-full border`,
                    isActive
                      ? tw`bg-emerald-50 border-emerald-300`
                      : tw`bg-gray-100 border-gray-300`,
                  ]}
                >
                  <Text
                    style={[
                      tw`text-[8px] font-black`,
                      isActive ? tw`text-emerald-700` : tw`text-gray-600`,
                    ]}
                  >
                    {isActive ? 'Active' : 'Inactive'}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Stock toggle */}
              <TouchableOpacity
                onPress={() => onToggleStock(item)}
                activeOpacity={0.7}
              >
                <View
                  style={[
                    tw`px-2 py-0.5 rounded-full border`,
                    item.inStock
                      ? tw`bg-pistachioGreenLight border-pistachioGreen`
                      : tw`bg-outOfStockBg border-outOfStockText`,
                  ]}
                >
                  <Text
                    style={[
                      tw`text-[8px] font-black`,
                      item.inStock ? tw`text-pistachioGreen` : tw`text-outOfStockText`,
                    ]}
                  >
                    {item.inStock ? 'In Stock' : 'Sold Out'}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* Action buttons */}
            <View style={tw`flex-row items-center gap-1.5`}>
              {/* Quick Make / Edit Special Offer */}
              <TouchableOpacity
                style={[
                  tw`w-7 h-7 rounded-lg border items-center justify-center`,
                  offerInfo.isOffer
                    ? tw`bg-butterYellow border-butterYellow`
                    : tw`bg-butterYellowLight border-butterYellow/60`,
                ]}
                onPress={() => onMakeOffer(item)}
                activeOpacity={0.7}
              >
                <Ionicons name={offerInfo.isOffer ? 'sparkles' : 'sparkles-outline'} size={13} color={COLORS.chocolateBrown} />
              </TouchableOpacity>

              {/* Edit */}
              <TouchableOpacity
                style={tw`w-7 h-7 rounded-lg bg-strawberryPinkLight border border-strawberryPink/30 items-center justify-center`}
                onPress={() => onEdit(item)}
                activeOpacity={0.7}
              >
                <Ionicons name="create-outline" size={14} color={COLORS.strawberryPink} />
              </TouchableOpacity>

              {/* Archive / Unarchive */}
              <TouchableOpacity
                style={[
                  tw`w-7 h-7 rounded-lg items-center justify-center border`,
                  isArchived
                    ? tw`bg-amber-100 border-amber-300`
                    : tw`bg-vanillaCream border-vanillaCreamDark`,
                ]}
                onPress={() => onToggleArchive(item)}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={isArchived ? 'arrow-undo-outline' : 'archive-outline'}
                  size={13}
                  color={isArchived ? '#B45309' : COLORS.chocolateBrown}
                />
              </TouchableOpacity>

              {/* Delete */}
              <TouchableOpacity
                style={tw`w-7 h-7 rounded-lg bg-red-50 border border-red-200 items-center justify-center`}
                onPress={() => onDelete(item.id)}
                activeOpacity={0.7}
              >
                <Ionicons name="trash-outline" size={13} color="#DC2626" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

// ─── Preset Product Images ────────────────────────────────────────────────────

const PRESET_PRODUCT_IMAGES = [
  { label: 'Vanilla Bean Bliss', url: 'https://images.unsplash.com/photo-1570197788417-0e82375c9371?w=500&auto=format&fit=crop&q=80', emoji: '🍦' },
  { label: 'Dark Fudge Scoop', url: 'https://images.unsplash.com/photo-1563805042-7684c019e1cb?w=500&auto=format&fit=crop&q=80', emoji: '🍫' },
  { label: 'Strawberry Swirl', url: 'https://images.unsplash.com/photo-1497034825429-c343d7c6a68f?w=500&auto=format&fit=crop&q=80', emoji: '🍓' },
  { label: 'Pistachio Crunch', url: 'https://images.unsplash.com/photo-1505394033641-40c6ad1178d7?w=500&auto=format&fit=crop&q=80', emoji: '🍨' },
  { label: 'Golden Pancake', url: 'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=500&auto=format&fit=crop&q=80', emoji: '🥞' },
  { label: 'Choc Drizzle Stack', url: 'https://images.unsplash.com/photo-1528207776546-365bb710ee93?w=500&auto=format&fit=crop&q=80', emoji: '🥞' },
  { label: 'Berry Compote', url: 'https://images.unsplash.com/photo-1464965911861-746a04b4bca6?w=500&auto=format&fit=crop&q=80', emoji: '🍒' },
  { label: 'Hot Ganache', url: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=500&auto=format&fit=crop&q=80', emoji: '🍫' },
  { label: 'Iced Coffee Frappé', url: 'https://images.unsplash.com/photo-1517701604599-bb29b565090c?w=500&auto=format&fit=crop&q=80', emoji: '☕' },
  { label: 'Vanilla Milkshake', url: 'https://images.unsplash.com/photo-1572490122747-3968b75cc699?w=500&auto=format&fit=crop&q=80', emoji: '🥤' },
  { label: 'Combo Delight', url: 'https://images.unsplash.com/photo-1504754524776-8f4f37790ca0?w=500&auto=format&fit=crop&q=80', emoji: '✨' },
];

// ─── Product Edit / Create Modal ──────────────────────────────────────────────

interface ProductFormValues {
  name: string;
  category: MenuItem['category'];
  flavor: string;
  description: string;
  price: string;
  originalPrice: string;
  discountPercent: string;
  imageUrl: string;
  rating: string;
  isSpecialOffer: boolean;
  offerTag: string;
  inStock: boolean;
  isActive: boolean;
  isArchived: boolean;
}

interface ProductEditModalProps {
  visible: boolean;
  item: MenuItem | null; // null = create mode
  defaultOfferMode?: boolean;
  onClose: () => void;
  onSave: (values: ProductFormValues, id?: string) => Promise<void>;
  saving: boolean;
  apiUrl: string;
  authToken?: string;
}

function ProductEditModal({ visible, item, defaultOfferMode = false, onClose, onSave, saving, apiUrl, authToken }: ProductEditModalProps) {
  const { t } = useLanguage();
  const isEdit = !!item;
  const [uploadingImage, setUploadingImage] = useState(false);
  const adminHeaders = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken || 'bestcream-admin-session-token'}` };

  const [form, setForm] = useState<ProductFormValues>({
    name: '',
    category: 'ice-cream',
    flavor: '',
    description: '',
    price: '',
    originalPrice: '',
    discountPercent: '',
    imageUrl: '',
    rating: '',
    isSpecialOffer: false,
    offerTag: '',
    inStock: true,
    isActive: true,
    isArchived: false,
  });

  // Sync form when item changes
  useEffect(() => {
    if (item) {
      setForm({
        name: item.name,
        category: item.category,
        flavor: item.flavor,
        description: item.description || '',
        price: String(item.price),
        originalPrice: item.originalPrice !== undefined ? String(item.originalPrice) : '',
        discountPercent: item.discountPercent !== undefined ? String(item.discountPercent) : '',
        imageUrl: item.imageUrl || '',
        rating: item.rating !== undefined ? String(item.rating) : '',
        isSpecialOffer: defaultOfferMode ? true : !!item.isSpecialOffer,
        offerTag: item.offerTag || '',
        inStock: item.inStock,
        isActive: item.isActive !== false,
        isArchived: !!item.isArchived,
      });
    } else {
      setForm({
        name: '',
        category: defaultOfferMode ? 'special-offer' : 'ice-cream',
        flavor: '',
        description: '',
        price: '',
        originalPrice: '',
        discountPercent: '',
        imageUrl: '',
        rating: '',
        isSpecialOffer: defaultOfferMode,
        offerTag: defaultOfferMode ? 'Special Offer' : '',
        inStock: true,
        isActive: true,
        isArchived: false,
      });
    }
  }, [item, visible, defaultOfferMode]);

  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    if (!form.name.trim() || !form.flavor.trim() || !form.price.trim()) {
      Alert.alert(
        'Missing Fields',
        'Product name, flavor and price are required.',
      );
      return;
    }
    await onSave(form, item?.id);
  };

  const handlePickFromGallery = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission Needed', 'Access to photos is required to upload product images.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
        base64: true,
      });

      if (result.canceled || !result.assets || !result.assets[0]) return;

      const asset = result.assets[0];
      setUploadingImage(true);

      const payload = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;

      const res = await fetch(`${apiUrl}/api/admin/upload-image`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          image: payload,
          filename: `${form.name || 'product'}.jpg`,
        }),
      });

      const json = await res.json();
      if (json.success && json.data?.url) {
        set('imageUrl', json.data.url);
        Alert.alert('📸 Image Uploaded', json.message || 'Image uploaded successfully!');
      } else {
        set('imageUrl', asset.uri);
        Alert.alert('Image Selected', json.message || 'Local preview updated.');
      }
    } catch (err: any) {
      console.warn('Image picker error:', err);
      Alert.alert('Upload Error', 'Could not upload image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleTakePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission Needed', 'Camera access is required to take a product photo.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
        base64: true,
      });

      if (result.canceled || !result.assets || !result.assets[0]) return;

      const asset = result.assets[0];
      setUploadingImage(true);

      const payload = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;

      const res = await fetch(`${apiUrl}/api/admin/upload-image`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          image: payload,
          filename: `${form.name || 'product'}.jpg`,
        }),
      });

      const json = await res.json();
      if (json.success && json.data?.url) {
        set('imageUrl', json.data.url);
        Alert.alert('📸 Photo Uploaded', json.message || 'Photo uploaded successfully!');
      } else {
        set('imageUrl', asset.uri);
      }
    } catch (err: any) {
      console.warn('Camera error:', err);
      Alert.alert('Camera Error', 'Could not take photo.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleUploadImageOptions = () => {
    Alert.alert(
      'Upload Product Image',
      'Select image source for Cloudinary upload:',
      [
        {
          text: '🖼️ Choose from Gallery',
          onPress: handlePickFromGallery,
        },
        {
          text: '📷 Take Photo',
          onPress: handleTakePhoto,
        },
        {
          text: 'Cancel',
          style: 'cancel',
        },
      ]
    );
  };

  const inputStyle = tw`bg-vanillaCream rounded-xl px-3 py-2.5 text-sm text-chocolateBrown border border-vanillaCreamDark`;
  const labelStyle = tw`text-[11px] font-black text-chocolateBrown mb-1 mt-3`;

  const categoriesList: MenuItem['category'][] = [
    'ice-cream',
    'pancake',
    'topping',
    'drink',
    'special-offer',
    'combo',
  ];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={tw`flex-1 bg-black/50 justify-end`}>
        <View style={tw`bg-white rounded-t-3xl max-h-9/10`}>
          {/* Header */}
          <View style={tw`flex-row justify-between items-center px-5 py-4 border-b border-vanillaCreamDark`}>
            <View style={tw`flex-row items-center gap-2`}>
              <View style={tw`w-8 h-8 rounded-xl bg-strawberryPink items-center justify-center`}>
                <Ionicons
                  name={isEdit ? 'create-outline' : 'add-circle-outline'}
                  size={18}
                  color={COLORS.white}
                />
              </View>
              <View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {isEdit ? t('adminEditProduct') : t('adminAddProduct')}
                </Text>
                <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                  {isEdit ? item?.name : t('adminMenuSubtitle')}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={tw`w-8 h-8 rounded-full bg-vanillaCream items-center justify-center`}
              activeOpacity={0.7}
            >
              <Ionicons name="close" size={18} color={COLORS.chocolateBrown} />
            </TouchableOpacity>
          </View>

          <ScrollView style={tw`px-5 pt-1`} showsVerticalScrollIndicator={false}>
            {/* Category selector */}
            <Text style={labelStyle}>{t('adminProductCategory')}</Text>
            <View style={tw`flex-row flex-wrap gap-2`}>
              {categoriesList.map((cat) => {
                const active = form.category === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[
                      tw`flex-row items-center gap-1.5 px-3 py-2 rounded-xl border`,
                      active
                        ? tw`bg-strawberryPink border-strawberryPink`
                        : tw`bg-vanillaCream border-vanillaCreamDark`,
                    ]}
                    onPress={() => {
                      set('category', cat);
                      if (cat === 'special-offer') {
                        set('isSpecialOffer', true);
                      }
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={tw`text-xs`}>{categoryEmoji(cat)}</Text>
                    <Text
                      style={[
                        tw`text-[11px] font-bold`,
                        active ? tw`text-white` : tw`text-chocolateBrown`,
                      ]}
                    >
                      {categoryLabel(cat, t)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Name */}
            <Text style={labelStyle}>{t('adminProductName')} *</Text>
            <TextInput
              style={inputStyle}
              placeholder={t('adminNamePlaceholder')}
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={form.name}
              onChangeText={(v) => set('name', v)}
            />

            {/* Flavor / Subtitle */}
            <Text style={labelStyle}>{t('adminProductFlavor')} *</Text>
            <TextInput
              style={inputStyle}
              placeholder={t('adminFlavorPlaceholder')}
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={form.flavor}
              onChangeText={(v) => set('flavor', v)}
            />

            {/* Description */}
            <Text style={labelStyle}>{t('adminProductDescription')}</Text>
            <TextInput
              style={[inputStyle, tw`h-16`]}
              placeholder={t('adminDescPlaceholder')}
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={form.description}
              onChangeText={(v) => set('description', v)}
              multiline
            />

            {/* Price & Rating row */}
            <View style={tw`flex-row gap-3`}>
              <View style={tw`flex-1`}>
                <Text style={labelStyle}>{t('adminProductPrice')} (XAF) *</Text>
                <TextInput
                  style={inputStyle}
                  placeholder={t('adminPricePlaceholder')}
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                  value={form.price}
                  onChangeText={(v) => set('price', v.replace(/[^0-9]/g, ''))}
                  keyboardType="number-pad"
                />
              </View>
              <View style={tw`w-24`}>
                <Text style={labelStyle}>{t('adminProductRating')}</Text>
                <TextInput
                  style={inputStyle}
                  placeholder="4.9"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                  value={form.rating}
                  onChangeText={(v) => set('rating', v.replace(/[^0-9.]/g, ''))}
                  keyboardType="decimal-pad"
                />
              </View>
            </View>

            {/* Image Upload & Presets */}
            <Text style={labelStyle}>Product Image & Photo Presets</Text>
            
            {/* Live Preview Box */}
            <View style={tw`bg-vanillaCream rounded-2xl p-3 border border-vanillaCreamDark mb-2`}>
              <View style={tw`flex-row items-center gap-3`}>
                <View style={tw`w-16 h-16 rounded-xl bg-vanillaCreamDark overflow-hidden items-center justify-center border border-vanillaCreamDark`}>
                  {form.imageUrl ? (
                    <Image source={{ uri: form.imageUrl }} style={tw`w-full h-full`} resizeMode="cover" />
                  ) : (
                    <Text style={tw`text-2xl`}>{categoryEmoji(form.category)}</Text>
                  )}
                </View>

                <View style={tw`flex-1 gap-1.5`}>
                  <TouchableOpacity
                    style={tw`flex-row items-center gap-1.5 bg-chocolateBrown px-3 py-2 rounded-xl`}
                    onPress={handleUploadImageOptions}
                    disabled={uploadingImage}
                    activeOpacity={0.8}
                  >
                    {uploadingImage ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="cloud-upload-outline" size={14} color={COLORS.white} />
                    )}
                    <Text style={tw`text-xs font-black text-white`}>
                      {uploadingImage ? 'Uploading Image…' : 'Choose Photo or Camera'}
                    </Text>
                  </TouchableOpacity>

                  {form.imageUrl ? (
                    <TouchableOpacity onPress={() => set('imageUrl', '')} activeOpacity={0.7}>
                      <Text style={tw`text-[10px] font-bold text-red-600`}>✕ Clear Image</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              {/* Preset Gallery Carousel */}
              <Text style={tw`text-[10px] font-black text-chocolateBrownMuted mt-2.5 mb-1.5 uppercase tracking-wider`}>
                Quick Pick Preset Photos:
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tw`gap-1.5`}>
                {PRESET_PRODUCT_IMAGES.map((preset, pIdx) => {
                  const isSelected = form.imageUrl === preset.url;
                  return (
                    <TouchableOpacity
                      key={pIdx}
                      style={[
                        tw`flex-row items-center gap-1 bg-white px-2.5 py-1.5 rounded-lg border`,
                        isSelected ? tw`border-strawberryPink bg-strawberryPinkLight` : tw`border-vanillaCreamDark`,
                      ]}
                      onPress={() => set('imageUrl', preset.url)}
                      activeOpacity={0.7}
                    >
                      <Text style={tw`text-xs`}>{preset.emoji}</Text>
                      <Text style={[tw`text-[10px] font-bold`, isSelected ? tw`text-strawberryPink` : tw`text-chocolateBrown`]}>
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Image URL Direct Input */}
            <TextInput
              style={inputStyle}
              placeholder="Or paste direct image URL (https://…)"
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={form.imageUrl}
              onChangeText={(v) => set('imageUrl', v)}
              autoCapitalize="none"
              autoCorrect={false}
            />

            {/* Activate / Deactivate Toggle */}
            <View style={tw`flex-row items-center justify-between mt-3 bg-vanillaCream rounded-xl px-3.5 py-3 border border-vanillaCreamDark`}>
              <View style={tw`flex-row items-center gap-2`}>
                <Ionicons
                  name={form.isActive ? 'eye-outline' : 'eye-off-outline'}
                  size={18}
                  color={form.isActive ? COLORS.pistachioGreen : COLORS.chocolateBrownMuted}
                />
                <View>
                  <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                    Product Active (Visible in Store)
                  </Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                    {form.isActive ? 'Customers can view and order this item' : 'Hidden from customers'}
                  </Text>
                </View>
              </View>
              <Switch
                value={form.isActive}
                onValueChange={(v) => set('isActive', v)}
                trackColor={{ false: COLORS.vanillaCreamDark, true: COLORS.pistachioGreen }}
                thumbColor={COLORS.white}
              />
            </View>

            {/* In stock toggle */}
            <View style={tw`flex-row items-center justify-between mt-2.5 bg-vanillaCream rounded-xl px-3.5 py-3 border border-vanillaCreamDark`}>
              <View style={tw`flex-row items-center gap-2`}>
                <Ionicons name="cube-outline" size={18} color={COLORS.chocolateBrown} />
                <View>
                  <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                    {t('adminProductInStock')}
                  </Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                    {form.inStock ? 'Available for immediate orders' : 'Shows as Sold Out'}
                  </Text>
                </View>
              </View>
              <Switch
                value={form.inStock}
                onValueChange={(v) => set('inStock', v)}
                trackColor={{ false: COLORS.vanillaCreamDark, true: COLORS.pistachioGreen }}
                thumbColor={COLORS.white}
              />
            </View>

            {/* Special offer toggle */}
            <View style={tw`flex-row items-center justify-between mt-2.5 bg-butterYellowLight rounded-xl px-3.5 py-3 border border-butterYellow/60`}>
              <View style={tw`flex-row items-center gap-2`}>
                <Ionicons name="sparkles" size={18} color={COLORS.chocolateBrown} />
                <View>
                  <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                    {t('adminProductOffer')}
                  </Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                    Highlight with badge on customer catalog
                  </Text>
                </View>
              </View>
              <Switch
                value={form.isSpecialOffer}
                onValueChange={(v) => set('isSpecialOffer', v)}
                trackColor={{ false: COLORS.vanillaCreamDark, true: COLORS.butterYellow }}
                thumbColor={COLORS.white}
              />
            </View>

            {/* Offer tag & discount pricing (only when special offer is on) */}
            {(form.isSpecialOffer || form.category === 'special-offer') && (
              <View style={tw`bg-butterYellowLight/60 rounded-2xl p-3.5 border border-butterYellow/60 mt-2`}>
                <Text style={tw`text-xs font-black text-chocolateBrown mb-1`}>
                  ✨ Special Offer Details & Pricing
                </Text>
                <Text style={tw`text-[10px] text-chocolateBrownMuted mb-2`}>
                  Write what the offer includes in Description above (e.g. "20% off" or "2 scoops + 2 pancakes"). Customers see the offer & discount automatically.
                </Text>

                <Text style={labelStyle}>{t('adminProductOfferTag')}</Text>
                <TextInput
                  style={inputStyle}
                  placeholder={t('adminOfferTagPlaceholder')}
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                  value={form.offerTag}
                  onChangeText={(v) => set('offerTag', v)}
                />

                <View style={tw`flex-row gap-3`}>
                  <View style={tw`flex-1`}>
                    <Text style={labelStyle}>Original Price (XAF)</Text>
                    <TextInput
                      style={inputStyle}
                      placeholder="e.g. 5000"
                      placeholderTextColor={COLORS.chocolateBrownMuted}
                      value={form.originalPrice}
                      onChangeText={(v) => {
                        const cleanOrig = v.replace(/[^0-9]/g, '');
                        set('originalPrice', cleanOrig);
                        const origNum = Number(cleanOrig);
                        const pctNum = Number(form.discountPercent);
                        if (origNum > 0 && pctNum > 0 && pctNum < 100) {
                          set('price', String(Math.round(origNum * (1 - pctNum / 100))));
                        }
                      }}
                      keyboardType="number-pad"
                    />
                  </View>
                  <View style={tw`w-28`}>
                    <Text style={labelStyle}>Discount (%)</Text>
                    <TextInput
                      style={inputStyle}
                      placeholder="e.g. 20"
                      placeholderTextColor={COLORS.chocolateBrownMuted}
                      value={form.discountPercent}
                      onChangeText={(v) => {
                        const cleanPct = v.replace(/[^0-9]/g, '').slice(0, 2);
                        set('discountPercent', cleanPct);
                        const pctNum = Number(cleanPct);
                        const origNum = Number(form.originalPrice) || Number(form.price);
                        if (origNum > 0 && pctNum > 0 && pctNum < 100) {
                          if (!form.originalPrice && form.price) {
                            set('originalPrice', form.price);
                          }
                          set('price', String(Math.round(origNum * (1 - pctNum / 100))));
                          if (!form.offerTag.trim()) {
                            set('offerTag', `${pctNum}% OFF`);
                          }
                        }
                      }}
                      keyboardType="number-pad"
                    />
                  </View>
                </View>

                {Number(form.originalPrice) > Number(form.price) && Number(form.price) > 0 && (
                  <View style={tw`bg-white px-3 py-2 rounded-xl border border-butterYellow mt-2.5 flex-row items-center justify-between`}>
                    <Text style={tw`text-[11px] font-bold text-chocolateBrown`}>
                      Customer Offer Price:
                    </Text>
                    <Text style={tw`text-xs font-black text-strawberryPink`}>
                      {Number(form.price).toLocaleString()} XAF (Save {(Number(form.originalPrice) - Number(form.price)).toLocaleString()} XAF)
                    </Text>
                  </View>
                )}
              </View>
            )}

            <View style={tw`h-6`} />
          </ScrollView>

          {/* Footer buttons */}
          <View style={tw`flex-row gap-3 px-5 py-4 border-t border-vanillaCreamDark`}>
            <TouchableOpacity
              style={tw`flex-1 bg-vanillaCream border border-vanillaCreamDark py-3.5 rounded-2xl items-center justify-center`}
              onPress={onClose}
              activeOpacity={0.8}
            >
              <Text style={tw`text-sm font-black text-chocolateBrown`}>
                {t('adminCancel')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                tw`flex-1 bg-strawberryPink py-3.5 rounded-2xl flex-row items-center justify-center gap-2`,
                saving && tw`opacity-70`,
              ]}
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
            >
              {saving ? (
                <ActivityIndicator size="small" color={COLORS.chocolateBrown} />
              ) : (
                <>
                  <Ionicons name="save-outline" size={16} color={COLORS.chocolateBrown} />
                  <Text style={tw`text-sm font-black text-chocolateBrown`}>
                    {t('adminSaveChanges')}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── Order Details Modal ───────────────────────────────────────────────────────

interface OrderDetailsModalProps {
  order: Order | null;
  visible: boolean;
  onClose: () => void;
  onUpdateStatus: (id: string, status: OrderStatus, note?: string) => void;
  onDelete: (id: string) => void;
  actionLoading: string | null;
}

function OrderDetailsModal({
  order,
  visible,
  onClose,
  onUpdateStatus,
  onDelete,
  actionLoading,
}: OrderDetailsModalProps) {
  const [showMap, setShowMap] = useState(false);
  if (!order) return null;

  const sc = statusColor(order.status);
  const s = order.status;
  const customerName = order.customerName || 'Customer';
  const isTerminal = s === 'completed' || s === 'rejected' || s === 'cancelled';

  // Order progression hierarchy to calculate timeline progress
  const progressHierarchy: Record<OrderStatus, number> = {
    pending: 1,
    accepted: 2,
    approved: 2,
    preparing: 3,
    ready: 4,
    'out-for-delivery': 5,
    completed: 6,
    received: 6,
    rejected: -1,
    cancelled: -1,
  };
  const currentStep = progressHierarchy[s] || 1;

  const standardTimeline = [
    { key: 'pending', label: 'Order Placed', icon: 'receipt-outline', step: 1 },
    { key: 'accepted', label: 'Order Accepted', icon: 'checkmark-circle-outline', step: 2 },
    { key: 'preparing', label: 'In the Kitchen (Preparing)', icon: 'flame-outline', step: 3 },
    { key: 'ready', label: 'Ready for Pickup / Dispatch', icon: 'bag-check-outline', step: 4 },
    ...(order.deliveryAddress
      ? [{ key: 'out-for-delivery', label: 'Out for Delivery (Rider en route)', icon: 'bicycle-outline', step: 5 }]
      : []),
    { key: 'completed', label: order.deliveryAddress ? 'Delivered & Completed' : 'Picked Up & Completed', icon: 'checkmark-done-circle', step: 6 },
  ];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={tw`flex-1 bg-vanillaCream`}>
        {/* Header */}
        <View style={tw`flex-row items-center justify-between px-5 pt-5 pb-3 bg-white border-b border-vanillaCreamDark`}>
          <View style={tw`flex-1`}>
            <Text style={tw`text-base font-black text-chocolateBrown`}>Order Details</Text>
            <Text style={tw`text-xs text-chocolateBrownMuted`}>{order.id}</Text>
          </View>
          <View style={[tw`flex-row items-center gap-1 px-2.5 py-1 rounded-xl border mr-3`, sc.bg, sc.border]}>
            <Ionicons name={sc.icon as any} size={13} color={sc.iconColor} />
            <Text style={[tw`text-xs font-black`, sc.text]}>{sc.label}</Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={tw`w-8 h-8 rounded-full bg-vanillaCreamDark items-center justify-center`}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={18} color={COLORS.chocolateBrown} />
          </TouchableOpacity>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={tw`px-5 pb-28 pt-4 gap-4`}>

          {/* ── Customer Notification Banner ── */}
          <View style={tw`flex-row items-center gap-2 bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 rounded-xl`}>
            <Ionicons name="notifications-outline" size={16} color="#059669" />
            <Text style={tw`text-xs text-emerald-800 font-semibold flex-1 leading-4`}>
              Customer is automatically notified via SMS/Push whenever you change the status.
            </Text>
          </View>

          {/* ── Status Actions Controller ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark gap-3`}>
            <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider mb-0.5`}>
              ⚡ Manage Order Status
            </Text>

            {/* Quick status stepper buttons */}
            <View style={tw`gap-2`}>
              {s === 'pending' && (
                <View style={tw`flex-row gap-2`}>
                  <TouchableOpacity
                    style={tw`flex-1 flex-row items-center justify-center gap-1.5 bg-pistachioGreen py-3 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'accepted')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    {actionLoading === order.id ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="checkmark-circle" size={16} color={COLORS.white} />
                    )}
                    <Text style={tw`text-xs font-black text-white`}>Accept Order</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={tw`flex-1 flex-row items-center justify-center gap-1.5 bg-red-50 border border-red-300 py-3 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'rejected')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="close-circle-outline" size={16} color="#DC2626" />
                    <Text style={tw`text-xs font-black text-red-600`}>Reject Order</Text>
                  </TouchableOpacity>
                </View>
              )}

              {s === 'accepted' && (
                <View style={tw`gap-2`}>
                  <TouchableOpacity
                    style={tw`flex-row items-center justify-center gap-1.5 bg-orange-500 py-3 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'preparing')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    {actionLoading === order.id ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="flame-outline" size={16} color={COLORS.white} />
                    )}
                    <Text style={tw`text-xs font-black text-white`}>Start Preparing (Kitchen)</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={tw`flex-row items-center justify-center gap-1.5 bg-red-50 border border-red-300 py-2.5 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'cancelled')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="ban-outline" size={14} color="#DC2626" />
                    <Text style={tw`text-xs font-bold text-red-600`}>Cancel Order</Text>
                  </TouchableOpacity>
                </View>
              )}

              {s === 'preparing' && (
                <View style={tw`gap-2`}>
                  <TouchableOpacity
                    style={tw`flex-row items-center justify-center gap-1.5 bg-blue-600 py-3 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'ready')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    {actionLoading === order.id ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="bag-check-outline" size={16} color={COLORS.white} />
                    )}
                    <Text style={tw`text-xs font-black text-white`}>Mark as Ready</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={tw`flex-row items-center justify-center gap-1.5 bg-red-50 border border-red-300 py-2.5 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'cancelled')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="ban-outline" size={14} color="#DC2626" />
                    <Text style={tw`text-xs font-bold text-red-600`}>Cancel Order</Text>
                  </TouchableOpacity>
                </View>
              )}

              {s === 'ready' && (
                <View style={tw`gap-2`}>
                  {order.deliveryAddress ? (
                    <TouchableOpacity
                      style={tw`flex-row items-center justify-center gap-1.5 bg-purple-600 py-3 rounded-xl`}
                      onPress={() => onUpdateStatus(order.id, 'out-for-delivery')}
                      disabled={actionLoading === order.id}
                      activeOpacity={0.8}
                    >
                      {actionLoading === order.id ? (
                        <ActivityIndicator size="small" color={COLORS.white} />
                      ) : (
                        <Ionicons name="bicycle-outline" size={16} color={COLORS.white} />
                      )}
                      <Text style={tw`text-xs font-black text-white`}>Mark Out for Delivery</Text>
                    </TouchableOpacity>
                  ) : null}

                  <TouchableOpacity
                    style={tw`flex-row items-center justify-center gap-1.5 bg-emerald-600 py-3 rounded-xl`}
                    onPress={() => onUpdateStatus(order.id, 'completed')}
                    disabled={actionLoading === order.id}
                    activeOpacity={0.8}
                  >
                    {actionLoading === order.id ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="checkmark-done-circle" size={16} color={COLORS.white} />
                    )}
                    <Text style={tw`text-xs font-black text-white`}>
                      Mark Completed {order.deliveryAddress ? '(Delivered)' : '(Customer Picked Up)'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {s === 'out-for-delivery' && (
                <TouchableOpacity
                  style={tw`flex-row items-center justify-center gap-1.5 bg-emerald-600 py-3.5 rounded-xl`}
                  onPress={() => onUpdateStatus(order.id, 'completed')}
                  disabled={actionLoading === order.id}
                  activeOpacity={0.8}
                >
                  {actionLoading === order.id ? (
                    <ActivityIndicator size="small" color={COLORS.white} />
                  ) : (
                    <Ionicons name="checkmark-done-circle" size={18} color={COLORS.white} />
                  )}
                  <Text style={tw`text-xs font-black text-white`}>Mark as Delivered & Completed</Text>
                </TouchableOpacity>
              )}

              {isTerminal && (
                <View style={[tw`flex-row items-center justify-center gap-1.5 py-3 rounded-xl border`, sc.bg, sc.border]}>
                  <Ionicons name={sc.icon as any} size={18} color={sc.iconColor} />
                  <Text style={[tw`text-xs font-black`, sc.text]}>Order is {sc.label}</Text>
                </View>
              )}
            </View>

            {/* Quick manual transition pills */}
            <View style={tw`pt-2 border-t border-vanillaCreamDark`}>
              <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted mb-2`}>
                Force / Change Status Directly:
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tw`gap-1.5`}>
                {(['accepted', 'preparing', 'ready', 'out-for-delivery', 'completed', 'cancelled'] as OrderStatus[]).map((st) => {
                  const isCurrent = st === s;
                  return (
                    <TouchableOpacity
                      key={st}
                      style={[
                        tw`px-2.5 py-1 rounded-lg border`,
                        isCurrent ? tw`bg-chocolateBrown border-chocolateBrown` : tw`bg-vanillaCream border-vanillaCreamDark`,
                      ]}
                      onPress={() => onUpdateStatus(order.id, st)}
                      disabled={isCurrent || actionLoading === order.id}
                      activeOpacity={0.7}
                    >
                      <Text style={[tw`text-[10px] font-bold capitalize`, isCurrent ? tw`text-white` : tw`text-chocolateBrown`]}>
                        {st.replace(/-/g, ' ')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          </View>

          {/* ── Customer Information ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark gap-2`}>
            <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider mb-1`}>👤 Customer Information</Text>
            <View style={tw`flex-row items-center gap-2`}>
              <Ionicons name="person-circle-outline" size={18} color={COLORS.strawberryPink} />
              <Text style={tw`text-sm font-black text-chocolateBrown`}>{customerName}</Text>
            </View>
            <View style={tw`flex-row items-center gap-2`}>
              <Ionicons name="call-outline" size={16} color={COLORS.chocolateBrownMuted} />
              <Text style={tw`text-sm font-semibold text-chocolateBrown`}>{order.phoneNumber}</Text>
            </View>
            <View style={tw`flex-row items-center gap-2`}>
              <Ionicons name="location-outline" size={16} color={COLORS.strawberryPink} />
              <Text style={tw`text-xs font-bold text-chocolateBrown flex-1`}>
                {order.deliveryAddress || 'Store Pickup (Yaoundé Centre-ville)'}
              </Text>
              {order.distanceKm ? (
                <Text style={tw`text-xs font-black text-strawberryPink`}>
                  {order.distanceKm.toFixed(1)} km
                </Text>
              ) : null}
            </View>
            <View style={tw`flex-row items-center gap-2`}>
              <Ionicons name="time-outline" size={16} color={COLORS.chocolateBrownMuted} />
              <Text style={tw`text-xs text-chocolateBrownMuted`}>
                Ordered: {formatDate(order.createdAt)} at {formatTime(order.createdAt)}
              </Text>
            </View>
          </View>

          {/* ── Fulfillment & Payment ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark gap-3`}>
            <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider mb-1`}>💳 Payment & Fulfillment</Text>
            <View style={tw`flex-row justify-between`}>
              <View style={tw`flex-row items-center gap-2`}>
                <Text style={tw`text-sm`}>{order.paymentMethod === 'mtn-momo' ? '📱' : '🟠'}</Text>
                <View>
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>
                    {order.paymentMethod === 'mtn-momo' ? 'MTN MoMo' : 'Orange Money'}
                  </Text>
                  <Text style={[tw`text-[11px] font-bold`, order.paymentStatus === 'paid' ? tw`text-emerald-700` : tw`text-amber-700`]}>
                    {order.paymentStatus === 'paid' ? '✓ Paid' : '⏳ Pending Payment'}
                  </Text>
                </View>
              </View>
              <View style={tw`flex-row items-center gap-2 bg-vanillaCream px-3 py-1.5 rounded-xl border border-vanillaCreamDark`}>
                <Text style={tw`text-sm`}>{order.deliveryAddress && !order.deliveryAddress.toLowerCase().includes('pickup') ? '🛵' : '🏬'}</Text>
                <Text style={tw`text-xs font-black text-chocolateBrown`}>
                  {order.deliveryAddress && !order.deliveryAddress.toLowerCase().includes('pickup') ? 'Home Delivery' : 'Store Pickup'}
                </Text>
              </View>
            </View>
            {(!order.deliveryAddress || order.deliveryAddress.toLowerCase().includes('pickup')) && (
              <View style={tw`flex-row items-center gap-2 bg-vanillaCream px-3 py-2 rounded-xl`}>
                <Ionicons name="timer-outline" size={15} color={COLORS.chocolateBrownMuted} />
                <Text style={tw`text-xs text-chocolateBrownMuted`}>Estimated pickup: <Text style={tw`font-black text-chocolateBrown`}>15–25 min</Text></Text>
              </View>
            )}
          </View>

          {/* ── Customer Delivery Location & GPS Navigation ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark gap-2.5`}>
            <View style={tw`flex-row items-center justify-between`}>
              <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider`}>
                📍 Customer Delivery Location
              </Text>
              {order.distanceKm ? (
                <View style={tw`bg-strawberryPinkLight px-2.5 py-0.5 rounded-full border border-strawberryPink/30`}>
                  <Text style={tw`text-xs font-black text-strawberryPink`}>
                    {order.distanceKm.toFixed(1)} km away
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Address Banner */}
            <View style={tw`bg-vanillaCream p-3 rounded-xl border border-vanillaCreamDark gap-1`}>
              <View style={tw`flex-row items-start gap-2`}>
                <Ionicons name="location-sharp" size={16} color={COLORS.strawberryPink} style={tw`mt-0.5`} />
                <View style={tw`flex-1`}>
                  <Text style={tw`text-sm font-bold text-chocolateBrown`}>
                    {order.deliveryAddress || 'Store Pickup (Yaoundé Centre-ville, Main Store)'}
                  </Text>
                  {order.deliveryFee !== undefined && order.deliveryFee > 0 ? (
                    <Text style={tw`text-xs font-semibold text-chocolateBrownMuted mt-0.5`}>
                      Delivery fee: <Text style={tw`font-bold text-chocolateBrown`}>{order.deliveryFee.toLocaleString()} XAF</Text>
                    </Text>
                  ) : null}
                </View>
              </View>

              {/* Coordinates & External Navigation button */}
              <View style={tw`flex-row items-center justify-between pt-2 mt-1 border-t border-vanillaCreamDark/60`}>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted`}>
                  {order.latitude && order.longitude
                    ? `GPS: ${order.latitude.toFixed(4)}, ${order.longitude.toFixed(4)}`
                    : 'GPS: Yaoundé Zone'}
                </Text>
                <TouchableOpacity
                  style={tw`flex-row items-center gap-1.5 bg-chocolateBrown px-3 py-1.5 rounded-xl`}
                  onPress={() => openExternalMaps(order.latitude, order.longitude, order.deliveryAddress)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="navigate-outline" size={13} color={COLORS.white} />
                  <Text style={tw`text-xs font-black text-white`}>Navigate GPS</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Map Preview Toggle Button */}
            <TouchableOpacity
              style={tw`flex-row items-center justify-between bg-vanillaCream px-3 py-2 rounded-xl border border-vanillaCreamDark`}
              onPress={() => setShowMap(!showMap)}
              activeOpacity={0.8}
            >
              <View style={tw`flex-row items-center gap-2`}>
                <Ionicons name="map-outline" size={15} color={COLORS.strawberryPink} />
                <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                  {showMap ? 'Hide In-App Map' : 'View In-App Interactive Map'}
                </Text>
              </View>
              <Ionicons name={showMap ? 'chevron-up' : 'chevron-down'} size={14} color={COLORS.chocolateBrownMuted} />
            </TouchableOpacity>

            {showMap && (
              <View style={tw`rounded-xl overflow-hidden mt-1 border border-vanillaCreamDark`}>
                <YaoundeMapView
                  userLatitude={order.latitude}
                  userLongitude={order.longitude}
                  userAddress={order.deliveryAddress || 'Customer Location'}
                  height={170}
                />
              </View>
            )}
          </View>

          {/* ── Ordered Products ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark`}>
            <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider mb-3`}>🛒 Ordered Products</Text>
            <View style={tw`gap-3`}>
              {order.items.map((item, idx) => (
                <View key={idx} style={tw`bg-vanillaCream rounded-xl p-3`}>
                  <View style={tw`flex-row items-start`}>
                    <Text style={tw`text-sm font-black text-strawberryPink w-7`}>{item.quantity}×</Text>
                    <View style={tw`flex-1`}>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{item.name}</Text>
                      {item.flavor ? (
                        <Text style={tw`text-xs text-chocolateBrownMuted`}>{item.flavor}</Text>
                      ) : null}
                    </View>
                    <Text style={tw`text-sm font-black text-chocolateBrown`}>
                      {(item.price * item.quantity).toLocaleString()} XAF
                    </Text>
                  </View>
                  {/* Customizations */}
                  {(item.servingStyle || item.sizeOption || item.pancakeStyle || (item.selectedToppings && item.selectedToppings.length > 0)) && (
                    <View style={tw`ml-7 mt-2 flex-row flex-wrap gap-1`}>
                      {item.servingStyle && (
                        <View style={tw`bg-strawberryPinkLight px-2 py-0.5 rounded-md`}>
                          <Text style={tw`text-[10px] font-bold text-strawberryPink`}>{item.servingStyle}</Text>
                        </View>
                      )}
                      {item.sizeOption && (
                        <View style={tw`bg-vanillaCreamDark px-2 py-0.5 rounded-md`}>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted`}>{item.sizeOption}</Text>
                        </View>
                      )}
                      {item.pancakeStyle && (
                        <View style={tw`bg-vanillaCreamDark px-2 py-0.5 rounded-md`}>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted`}>{item.pancakeStyle}</Text>
                        </View>
                      )}
                      {item.selectedToppings && item.selectedToppings.map((topping, ti) => (
                        <View key={ti} style={tw`bg-butterYellowLight px-2 py-0.5 rounded-md`}>
                          <Text style={tw`text-[10px] text-amber-800`}>+ {topping.name}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  {item.specialNotes ? (
                    <View style={tw`ml-7 mt-1.5 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg`}>
                      <Text style={tw`text-[10px] font-bold text-red-700`}>📝 {item.specialNotes}</Text>
                    </View>
                  ) : null}
                </View>
              ))}
            </View>

            {/* Order Total */}
            <View style={tw`flex-row justify-between items-center mt-4 pt-3 border-t border-vanillaCreamDark`}>
              <Text style={tw`text-sm font-black text-chocolateBrownMuted`}>Order Total</Text>
              <Text style={tw`text-xl font-black text-chocolateBrown`}>{order.totalAmount.toLocaleString()} XAF</Text>
            </View>
          </View>

          {/* ── Order Status History (Recorded Timestamps) ── */}
          <View style={tw`bg-white rounded-2xl p-4 border border-vanillaCreamDark`}>
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <Text style={tw`text-xs font-black text-chocolateBrownMuted uppercase tracking-wider`}>
                📋 Recorded Status History
              </Text>
              <View style={tw`bg-vanillaCream px-2 py-0.5 rounded-md border border-vanillaCreamDark`}>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>
                  {order.statusHistory?.length || 1} update{order.statusHistory && order.statusHistory.length > 1 ? 's' : ''}
                </Text>
              </View>
            </View>

            {order.statusHistory && order.statusHistory.length > 0 ? (
              <View style={tw`gap-2`}>
                {order.statusHistory.map((h, hIdx) => {
                  const hSc = statusColor(h.status);
                  return (
                    <View key={hIdx} style={tw`flex-row items-start justify-between bg-vanillaCream p-2.5 rounded-xl border border-vanillaCreamDark`}>
                      <View style={tw`flex-row items-center gap-2 flex-1 mr-2`}>
                        <View style={[tw`w-6 h-6 rounded-full items-center justify-center border`, hSc.bg, hSc.border]}>
                          <Ionicons name={hSc.icon as any} size={12} color={hSc.iconColor} />
                        </View>
                        <View style={tw`flex-1`}>
                          <Text style={[tw`text-xs font-black capitalize`, hSc.text]}>
                            {h.status.replace(/-/g, ' ')}
                          </Text>
                          {h.note ? (
                            <Text style={tw`text-[10px] text-chocolateBrownMuted mt-0.5`}>
                              Note: {h.note}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>
                        {formatDate(h.changedAt)} {formatTime(h.changedAt)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={tw`bg-vanillaCream p-2.5 rounded-xl border border-vanillaCreamDark flex-row justify-between items-center`}>
                <Text style={tw`text-xs font-bold text-chocolateBrown`}>Order Placed (pending)</Text>
                <Text style={tw`text-[10px] text-chocolateBrownMuted`}>{formatDate(order.createdAt)} {formatTime(order.createdAt)}</Text>
              </View>
            )}

            {/* Lifecycle Progress Flow */}
            <View style={tw`mt-4 pt-3 border-t border-vanillaCreamDark`}>
              <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted uppercase tracking-wider mb-3`}>
                Progress Stepper
              </Text>
              <View style={tw`gap-0`}>
                {standardTimeline.map((step, idx) => {
                  const isLast = idx === standardTimeline.length - 1;
                  const isDone = currentStep >= step.step;
                  const isCurrent = currentStep === step.step;
                  return (
                    <View key={step.key} style={tw`flex-row`}>
                      <View style={tw`items-center w-8`}>
                        <View
                          style={[
                            tw`w-7 h-7 rounded-full items-center justify-center`,
                            isCurrent
                              ? tw`bg-chocolateBrown border-2 border-strawberryPink`
                              : isDone
                              ? tw`bg-pistachioGreen`
                              : tw`bg-vanillaCreamDark`,
                          ]}
                        >
                          <Ionicons
                            name={step.icon as any}
                            size={13}
                            color={isDone || isCurrent ? COLORS.white : COLORS.chocolateBrownMuted}
                          />
                        </View>
                        {!isLast && (
                          <View style={[tw`w-0.5 flex-1 my-1`, isDone ? tw`bg-pistachioGreen` : tw`bg-vanillaCreamDark`]} />
                        )}
                      </View>
                      <View style={[tw`flex-1 pl-3`, !isLast && tw`pb-3.5`]}>
                        <Text style={[tw`text-xs font-bold`, isCurrent ? tw`text-strawberryPink font-black` : isDone ? tw`text-chocolateBrown` : tw`text-chocolateBrownMuted`]}>
                          {step.label}
                        </Text>
                        <Text style={tw`text-[9px] text-chocolateBrownMuted`}>
                          {isCurrent ? '● Current Status' : isDone ? '✓ Completed' : '○ Upcoming'}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          </View>

          {/* ── Delete Button ── */}
          <TouchableOpacity
            style={tw`flex-row items-center justify-center gap-2 bg-red-50 border border-red-300 py-3 rounded-2xl`}
            onPress={() => { onDelete(order.id); onClose(); }}
            activeOpacity={0.8}
          >
            <Ionicons name="trash-outline" size={16} color="#DC2626" />
            <Text style={tw`text-sm font-black text-red-600`}>Delete Order</Text>
          </TouchableOpacity>

        </ScrollView>
      </View>
    </Modal>
  );
}

// ─── Shared Order Sorting Helper ──────────────────────────────────────────────

const ORDER_STATUS_RANK: Record<string, number> = {
  pending: 0,
  accepted: 1,
  approved: 1,
  preparing: 2,
  ready: 3,
  'out-for-delivery': 4,
  completed: 5,
  received: 5,
  cancelled: 6,
  rejected: 7,
};

function sortOrdersByPriority(list: Order[]): Order[] {
  return [...list].sort((a, b) => {
    const rankA = ORDER_STATUS_RANK[a.status] ?? 99;
    const rankB = ORDER_STATUS_RANK[b.status] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

// ─── Main AdminScreen ─────────────────────────────────────────────────────────

export default function AdminScreen({ apiUrl, adminName, authToken, onLogout }: AdminScreenProps) {
  // Always use the admin session token; fall back to the static one for offline/demo
  const adminToken = authToken || 'bestcream-admin-session-token';
  const adminHeaders = useMemo(
    () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` }),
    [adminToken]
  );
  const { t, language } = useLanguage();

  // Tab state (default to overview dashboard)
  const [adminTab, setAdminTab] = useState<AdminTab>('overview');

  // Analytics & Sales Statistics state
  const [analytics, setAnalytics] = useState<SalesAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [chartDays, setChartDays] = useState<number>(7);
  const [selectedBar, setSelectedBar] = useState<SalesChartDataPoint | null>(null);

  // Orders state
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7days' | 'month'>('all');
  const [orderPage, setOrderPage] = useState(1);
  const [selectedOrderDetails, setSelectedOrderDetails] = useState<Order | null>(null);
  const [orderDetailsVisible, setOrderDetailsVisible] = useState(false);
  const ORDERS_PER_PAGE = 6;

  // Products state
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [productStatusFilter, setProductStatusFilter] = useState<ProductStatusFilter>('all');
  const [productSearch, setProductSearch] = useState('');
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [offerModalDefaultMode, setOfferModalDefaultMode] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);

  // Reviews moderation state
  const [reviewsModalVisible, setReviewsModalVisible] = useState(false);
  const [allReviews, setAllReviews] = useState<(ProductReview & { productName?: string })[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);

  const fetchAllReviews = useCallback(async () => {
    setReviewsLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/reviews`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setAllReviews(json.data);
      }
    } catch {
      // ignore
    } finally {
      setReviewsLoading(false);
    }
  }, [apiUrl, adminToken]);

  const handleDeleteReview = (reviewId: string) => {
    Alert.alert('Delete Review', 'Remove this customer review permanently?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await fetch(`${apiUrl}/api/reviews/${reviewId}`, {
              method: 'DELETE',
              headers: adminHeaders,
            });
            const json = await res.json();
            if (json.success) {
              setAllReviews((prev) => prev.filter((r) => r.id !== reviewId));
            } else {
              Alert.alert('Error', json.message || 'Could not delete review.');
            }
          } catch {
            Alert.alert('Connection Error', 'Failed to delete review.');
          }
        },
      },
    ]);
  };

  // Notifications state
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState<number>(0);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [notifsModalVisible, setNotifsModalVisible] = useState<boolean>(false);

  // ── Daily Menu state ───────────────────────────────────────────────────────
  const formatLocalDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const getLocalToday = () => formatLocalDate(new Date());
  const [dailyMenus, setDailyMenus] = useState<DailyMenu[]>([]);
  const [dmSelectedDate, setDmSelectedDate] = useState<string>(getLocalToday());
  const [dmLoading, setDmLoading] = useState(false);
  const [dmSaving, setDmSaving] = useState(false);
  const [dmPublishing, setDmPublishing] = useState(false);
  const [dmRefreshing, setDmRefreshing] = useState(false);
  const [dmPreviewVisible, setDmPreviewVisible] = useState(false);
  const [dmCustomFlavor, setDmCustomFlavor] = useState('');
  const [dmTitleDraft, setDmTitleDraft] = useState('');
  const [dmNotesDraft, setDmNotesDraft] = useState('');
  const [dmProductSearch, setDmProductSearch] = useState('');

  const ICE_CREAM_FLAVORS = [
    'Vanilla Bean', 'Dark Chocolate Fudge', 'Strawberry Swirl', 'Mango Sorbet',
    'Pistachio Cream', 'Salted Caramel', 'Mint Choc Chip', 'Cookies & Cream',
    'Passion Fruit', 'Coconut Bliss', 'Banana Split', 'Bubblegum',
    'Tiramisu', 'Hazelnut Praline', 'Raspberry Ripple',
  ];

  const currentDailyMenu = useMemo(
    () => dailyMenus.find((m) => m.date === dmSelectedDate) || null,
    [dailyMenus, dmSelectedDate]
  );

  useEffect(() => {
    setDmTitleDraft(currentDailyMenu?.title || `Menu for ${dmSelectedDate}`);
    setDmNotesDraft(currentDailyMenu?.notes || '');
  }, [currentDailyMenu?.id, currentDailyMenu?.title, currentDailyMenu?.notes, dmSelectedDate]);

  const fetchDailyMenus = useCallback(async (opts?: { silent?: boolean }) => {
    if (opts?.silent) setDmRefreshing(true);
    else setDmLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/admin/daily-menu`, { headers: adminHeaders });
      const json = await res.json();
      if (res.ok && json.success && Array.isArray(json.data)) {
        setDailyMenus(json.data);
      }
    } catch (_) {}
    if (opts?.silent) setDmRefreshing(false);
    else setDmLoading(false);
  }, [apiUrl, adminHeaders]);

  const saveDailyMenu = useCallback(async (
    menu: Partial<DailyMenu> & { date: string },
    targetMenuId?: string
  ): Promise<DailyMenu | null> => {
    setDmSaving(true);
    try {
      const idToUpdate = targetMenuId || currentDailyMenu?.id;
      const res = await fetch(
        idToUpdate ? `${apiUrl}/api/admin/daily-menu/${idToUpdate}` : `${apiUrl}/api/admin/daily-menu`,
        {
          method: idToUpdate ? 'PUT' : 'POST',
          headers: adminHeaders,
          body: JSON.stringify(menu),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.success || !json.data) {
        Alert.alert('Daily Menu Error', json?.message || 'Could not save daily menu changes.');
        return null;
      }
      const saved: DailyMenu = json.data;
      setDailyMenus((prev) => {
        const exists = prev.some((m) => m.id === saved.id || m.date === saved.date);
        return exists
          ? prev.map((m) => (m.id === saved.id || m.date === saved.date ? saved : m))
          : [...prev, saved];
      });
      return saved;
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Network error saving daily menu.');
      return null;
    } finally {
      setDmSaving(false);
    }
  }, [apiUrl, adminHeaders, currentDailyMenu]);

  const fetchMenuRef = useRef<() => Promise<void>>(async () => {});

  const publishAndRefreshDailyMenu = useCallback(async (publishState: boolean) => {
    if (!currentDailyMenu) return;
    setDmPublishing(true);
    setDmRefreshing(true);
    try {
      const saved = await saveDailyMenu({
        ...currentDailyMenu,
        title: dmTitleDraft.trim() || currentDailyMenu.title || `Menu for ${dmSelectedDate}`,
        notes: dmNotesDraft.trim(),
        isPublished: publishState,
      }, currentDailyMenu.id);

      if (saved) {
        await Promise.all([fetchDailyMenus({ silent: true }), fetchMenuRef.current()]);
        Alert.alert(
          publishState ? 'Published & Synced!' : 'Moved to Draft',
          publishState
            ? `Menu for ${dmSelectedDate} is now live and refreshed for customers.`
            : `Menu for ${dmSelectedDate} is saved as a draft.`
        );
      }
    } finally {
      setDmPublishing(false);
      setDmRefreshing(false);
    }
  }, [currentDailyMenu, dmTitleDraft, dmNotesDraft, dmSelectedDate, saveDailyMenu, fetchDailyMenus]);

  const deleteDailyMenu = useCallback(() => {
    if (!currentDailyMenu) return;
    Alert.alert(
      'Delete Daily Menu',
      `Remove the daily menu for ${currentDailyMenu.date}? Customers will fall back to the standard menu.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDmSaving(true);
            try {
              const res = await fetch(`${apiUrl}/api/admin/daily-menu/${currentDailyMenu.id}`, {
                method: 'DELETE',
                headers: adminHeaders,
              });
              const json = await res.json();
              if (!res.ok || !json.success) {
                Alert.alert('Error', json?.message || 'Failed to delete menu.');
                return;
              }
              setDailyMenus((prev) => prev.filter((m) => m.id !== currentDailyMenu.id));
            } catch (e: any) {
              Alert.alert('Error', e?.message || 'Network error deleting menu.');
            } finally {
              setDmSaving(false);
            }
          },
        },
      ]
    );
  }, [apiUrl, adminHeaders, currentDailyMenu]);

  const handleAddCustomFlavor = useCallback(async () => {
    if (!currentDailyMenu) return;
    const cleaned = dmCustomFlavor.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;

    const alreadyExists = currentDailyMenu.availableFlavors.some(
      (f) => f.toLowerCase() === cleaned.toLowerCase()
    );
    if (alreadyExists) {
      Alert.alert('Already Added', `"${cleaned}" is already in today's available flavours.`);
      setDmCustomFlavor('');
      return;
    }

    const updated = [...currentDailyMenu.availableFlavors, cleaned];
    setDmCustomFlavor('');
    await saveDailyMenu({ ...currentDailyMenu, availableFlavors: updated }, currentDailyMenu.id);
  }, [currentDailyMenu, dmCustomFlavor, saveDailyMenu]);

  const updateDailyProductOverride = useCallback(async (
    productId: string,
    patch: Partial<DailyMenuItemOverride>
  ) => {
    if (!currentDailyMenu) return;
    const existing = currentDailyMenu.items.find((it) => it.menuItemId === productId);
    const nextItem: DailyMenuItemOverride = {
      menuItemId: productId,
      isAvailable: patch.isAvailable !== undefined ? patch.isAvailable : (existing ? existing.isAvailable : true),
      dailyPrice: 'dailyPrice' in patch ? patch.dailyPrice : existing?.dailyPrice,
      availableQuantity: 'availableQuantity' in patch ? patch.availableQuantity : existing?.availableQuantity,
      availableFlavors: 'availableFlavors' in patch ? patch.availableFlavors : existing?.availableFlavors,
    };
    const items = currentDailyMenu.items.filter((it) => it.menuItemId !== productId);
    items.push(nextItem);
    await saveDailyMenu({ ...currentDailyMenu, items }, currentDailyMenu.id);
  }, [currentDailyMenu, saveDailyMenu]);

  // ── Payments state ─────────────────────────────────────────────────────────
  const [payments, setPayments] = useState<PaymentTransaction[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'all' | 'mtn-momo' | 'orange-money'>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'paid' | 'pending' | 'failed'>('all');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [selectedPayment, setSelectedPayment] = useState<PaymentTransaction | null>(null);
  const [paymentDetailVisible, setPaymentDetailVisible] = useState(false);

  const fetchPayments = useCallback(async () => {
    setPaymentsLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/admin/payments`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success) setPayments(json.data);
    } catch (_) {}
    setPaymentsLoading(false);
  }, [apiUrl, adminHeaders]);

  const filteredPayments = useMemo(() => {
    let list = payments;
    if (paymentMethodFilter !== 'all') list = list.filter((p) => p.paymentMethod === paymentMethodFilter);
    if (paymentStatusFilter !== 'all') list = list.filter((p) => p.status === paymentStatusFilter);
    if (paymentSearch.trim()) {
      const q = paymentSearch.toLowerCase();
      list = list.filter((p) =>
        p.customerName.toLowerCase().includes(q) ||
        p.transactionRef.toLowerCase().includes(q) ||
        p.orderId.toLowerCase().includes(q)
      );
    }
    return list;
  }, [payments, paymentMethodFilter, paymentStatusFilter, paymentSearch]);

  // ── Customers state ────────────────────────────────────────────────────────
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [customerDetailVisible, setCustomerDetailVisible] = useState(false);

  const fetchCustomers = useCallback(async () => {
    setCustomersLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/admin/customers`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setCustomers(json.data);
      }
    } catch (_) {}
    setCustomersLoading(false);
  }, [apiUrl, adminHeaders]);

  const filteredCustomers = useMemo(() => {
    if (!customerSearch.trim()) return customers;
    const q = customerSearch.toLowerCase().trim();
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone && c.phone.includes(q))
    );
  }, [customers, customerSearch]);

  // ── Business Settings state ────────────────────────────────────────────────
  const [settings, setSettings] = useState<BusinessSettings>({
    businessName: 'Best Cream',
    logoUrl: '',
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
  });
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);

  const fetchSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/settings`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && json.data) {
        setSettings(json.data);
      }
    } catch (_) {}
    setSettingsLoading(false);
  }, [apiUrl, adminHeaders]);

  const handleSaveSettings = async () => {
    setSettingsSaving(true);
    try {
      const res = await fetch(`${apiUrl}/api/admin/settings`, {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (json.success) {
        Alert.alert('Saved!', 'Business settings have been updated successfully.');
        setSettings(json.data);
      } else {
        Alert.alert('Error', json.message || 'Failed to update settings.');
      }
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Network error.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleUploadLogo = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets[0]) {
        const asset = result.assets[0];
        setLogoUploading(true);
        const base64Data = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;

        const res = await fetch(`${apiUrl}/api/admin/upload-image`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ image: base64Data }),
        });
        const json = await res.json();
        if (json.success && json.url) {
          setSettings((prev) => ({ ...prev, logoUrl: json.url }));
          Alert.alert('Logo Uploaded', 'New business logo uploaded to Cloudinary! Tap "Save Changes" to apply.');
        } else {
          Alert.alert('Error', json.message || 'Upload failed.');
        }
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not pick image.');
    } finally {
      setLogoUploading(false);
    }
  };

  const topInset = Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 12 : 12;

  // ── Fetch notifications ────────────────────────────────────────────────────
  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch(`${apiUrl}/api/admin/notifications`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && json.data) {
        setNotifications(json.data.notifications || []);
        setUnreadNotifCount(json.data.unreadCount || 0);
      }
    } catch {
      // Live data only — keep existing notifications
    }
  }, [apiUrl, adminHeaders]);

  const handleMarkNotifAsRead = async (id: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, read: true } : n))
    );
    setUnreadNotifCount((prev) => Math.max(0, prev - 1));
    try {
      await fetch(`${apiUrl}/api/admin/notifications/${id}/read`, { method: 'PATCH', headers: adminHeaders });
    } catch {}
  };

  const handleMarkAllNotifsAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadNotifCount(0);
    try {
      await fetch(`${apiUrl}/api/admin/notifications/mark-all-read`, { method: 'PATCH', headers: adminHeaders });
    } catch {}
  };

  // Filtered notifications
  const displayedNotifications = useMemo(() => {
    if (notifFilter === 'unread') {
      return notifications.filter((n) => !n.read);
    }
    return notifications;
  }, [notifications, notifFilter]);

  // ── Fetch analytics from Supabase ──────────────────────────────────────────
  const fetchAnalytics = useCallback(async (period = chartPeriod, days = chartDays, silent = false) => {
    if (!silent) setAnalyticsLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/admin/analytics?period=${period}&days=${days}`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && json.data) {
        setAnalytics(json.data);
      }
    } catch {
      // Local calculation fallback if server is offline
    } finally {
      setAnalyticsLoading(false);
    }
  }, [apiUrl, adminHeaders, chartPeriod, chartDays]);

  // ── Fetch orders ────────────────────────────────────────────────────────────
  const fetchOrders = useCallback(async (silent = false) => {
    if (!silent) setOrdersLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/orders`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setOrders(sortOrdersByPriority(json.data));
        setLastRefresh(new Date());
      }
    } catch {
      if (!silent) Alert.alert('Connection Error', 'Could not reach the server. Check your network.');
    } finally {
      setOrdersLoading(false);
      setRefreshing(false);
    }
  }, [apiUrl, adminHeaders]);

  // ── Fetch menu ──────────────────────────────────────────────────────────────
  const fetchMenu = useCallback(async () => {
    setProductsLoading(true);
    try {
      const res = await fetch(`${apiUrl}/api/menu`, { headers: adminHeaders });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setMenuItems(json.data);
      }
    } catch {
      Alert.alert('Connection Error', 'Could not load the menu.');
    } finally {
      setProductsLoading(false);
    }
  }, [apiUrl, adminHeaders]);
  fetchMenuRef.current = fetchMenu;

  // Initial load, live Socket.IO order listeners, and 15s fallback poll
  useEffect(() => {
    fetchOrders();
    fetchAnalytics(chartPeriod, chartDays);
    fetchNotifications();

    const unsubCreated = onSocketEvent<Order>('order:created', (newOrder) => {
      if (!newOrder?.id) return;
      setOrders((prev) => {
        const filtered = prev.filter((o) => o.id !== newOrder.id);
        return sortOrdersByPriority([newOrder, ...filtered]);
      });
      setLastRefresh(new Date());
      fetchNotifications();
      fetchAnalytics(chartPeriod, chartDays, true);
    });

    const unsubOrdersUpdated = onSocketEvent<Order[]>('orders:updated', (allOrders) => {
      if (!Array.isArray(allOrders)) return;
      setOrders(sortOrdersByPriority(allOrders));
      setLastRefresh(new Date());
    });

    const unsubStatusUpdated = onSocketEvent<Order>('order:status_updated', (updatedOrder) => {
      if (!updatedOrder?.id) return;
      setOrders((prev) =>
        sortOrdersByPriority(
          prev.some((o) => o.id === updatedOrder.id)
            ? prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
            : [updatedOrder, ...prev]
        )
      );
      setLastRefresh(new Date());
    });

    const interval = setInterval(() => {
      fetchOrders(true);
      fetchAnalytics(chartPeriod, chartDays, true);
      fetchNotifications();
    }, 15000);
    return () => {
      unsubCreated();
      unsubOrdersUpdated();
      unsubStatusUpdated();
      clearInterval(interval);
    };
  }, [fetchOrders, fetchAnalytics, fetchNotifications, chartPeriod, chartDays]);

  // Update chart whenever period or range changes
  useEffect(() => {
    fetchAnalytics(chartPeriod, chartDays, true);
  }, [chartPeriod, chartDays, fetchAnalytics]);

  // Fetch menu on mount & subscribe to live Socket.IO menu updates
  useEffect(() => {
    fetchMenu();
    const unsubMenu = onSocketEvent<MenuItem[]>('menu:updated', (updatedMenu) => {
      if (Array.isArray(updatedMenu)) {
        setMenuItems(updatedMenu);
      }
    });
    return () => {
      unsubMenu();
    };
  }, [fetchMenu]);

  // Fetch daily menus when tab opens & sync live updates
  useEffect(() => {
    if (adminTab === 'daily-menu') {
      fetchDailyMenus();
      if (menuItems.length === 0) fetchMenu();
    }
    const unsubDaily = onSocketEvent('daily-menu:updated', () => {
      if (adminTab === 'daily-menu') {
        fetchDailyMenus({ silent: true });
      }
    });
    return () => unsubDaily();
  }, [adminTab, fetchDailyMenus, fetchMenu, menuItems.length]);

  // Fetch payments when tab opens
  useEffect(() => {
    if (adminTab === 'payments') fetchPayments();
  }, [adminTab, fetchPayments]);

  // Fetch customers when tab opens
  useEffect(() => {
    if (adminTab === 'customers') fetchCustomers();
  }, [adminTab, fetchCustomers]);

  // Fetch settings when tab opens
  useEffect(() => {
    if (adminTab === 'settings') fetchSettings();
  }, [adminTab, fetchSettings]);

  // Fallback stats computed from current orders
  const computedStats = useMemo(() => {
    const isPaid = (s: Order['status']) =>
      s === 'accepted' || s === 'preparing' || s === 'ready' ||
      s === 'out-for-delivery' || s === 'completed' ||
      s === 'approved' || s === 'received';
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    let salesToday = 0;
    let salesThisWeek = 0;
    let salesThisMonth = 0;

    for (const o of orders) {
      const t = new Date(o.createdAt).getTime();
      if (isPaid(o.status)) {
        if (t >= startOfToday.getTime()) salesToday += o.totalAmount;
        if (t >= now - 7 * 86400000) salesThisWeek += o.totalAmount;
        if (t >= now - 30 * 86400000) salesThisMonth += o.totalAmount;
      }
    }

    return { salesToday, salesThisWeek, salesThisMonth };
  }, [orders]);

  // Chart data points
  const chartPoints: SalesChartDataPoint[] = analytics?.chart?.data || [
    { label: 'Mon', revenue: 25000, ordersCount: 4 },
    { label: 'Tue', revenue: 18000, ordersCount: 3 },
    { label: 'Wed', revenue: 32000, ordersCount: 5 },
    { label: 'Thu', revenue: 15000, ordersCount: 2 },
    { label: 'Fri', revenue: 45000, ordersCount: 7 },
    { label: 'Sat', revenue: 52000, ordersCount: 8 },
    { label: 'Today', revenue: 19000, ordersCount: 3 },
  ];

  // ── Order status update ─────────────────────────────────────────────────────
  const STATUS_CONFIRM: Partial<Record<OrderStatus, { title: string; message: string; confirmText: string }>> = {
    rejected:  { title: 'Reject Order',   message: 'Are you sure you want to reject this order? The customer will be notified.', confirmText: 'Reject' },
    cancelled: { title: 'Cancel Order',   message: 'Cancel this order? The customer will be notified.', confirmText: 'Cancel Order' },
    completed: { title: 'Mark Completed', message: 'Confirm the customer has received/picked up this order?', confirmText: 'Yes, Completed' },
  };

  const handleUpdateStatus = (orderId: string, newStatus: OrderStatus, note?: string) => {
    const confirm = STATUS_CONFIRM[newStatus];
    const doUpdate = async () => {
      setActionLoading(orderId);
      try {
        const res = await fetch(`${apiUrl}/api/orders/${orderId}/status`, {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({ status: newStatus, note }),
        });
        const json = await res.json();
        if (json.success) {
          setOrders((prev) =>
            prev.map((o) =>
              o.id === orderId
                ? {
                    ...o,
                    status: newStatus,
                    statusHistory: [
                      ...(o.statusHistory || []),
                      { status: newStatus, changedAt: new Date().toISOString(), note },
                    ],
                    paymentStatus: (newStatus === 'accepted' || newStatus === 'completed') ? 'paid' : o.paymentStatus,
                    cancelReason: note || o.cancelReason,
                  }
                : o
            )
          );
          // Also update selectedOrderDetails if it's open
          setSelectedOrderDetails((prev) =>
            prev?.id === orderId
              ? {
                  ...prev,
                  status: newStatus,
                  statusHistory: [
                    ...(prev.statusHistory || []),
                    { status: newStatus, changedAt: new Date().toISOString(), note },
                  ],
                }
              : prev
          );
        } else {
          Alert.alert('Error', json.message || 'Could not update status.');
        }
      } catch {
        Alert.alert('Connection Error', 'Could not update order status on the server. Please check your connection.');
      } finally {
        setActionLoading(null);
      }
    };

    if (confirm) {
      Alert.alert(confirm.title, confirm.message, [
        { text: 'Go Back', style: 'cancel' },
        { text: confirm.confirmText, style: 'destructive', onPress: doUpdate },
      ]);
    } else {
      doUpdate();
    }
  };

  const handleDeleteOrder = (orderId: string) => {
    Alert.alert(
      'Delete Order',
      'Permanently remove this order from the list?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(orderId);
            try {
              await fetch(`${apiUrl}/api/orders/${orderId}`, { method: 'DELETE', headers: adminHeaders });
            } catch {}
            setOrders((prev) => prev.filter((o) => o.id !== orderId));
            setActionLoading(null);
          },
        },
      ],
      { cancelable: true }
    );
  };

  // ── Product actions ─────────────────────────────────────────────────────────
  const openCreateModal = () => {
    setEditingItem(null);
    setOfferModalDefaultMode(false);
    setEditModalVisible(true);
  };

  const openCreateOfferModal = () => {
    setEditingItem(null);
    setOfferModalDefaultMode(true);
    setEditModalVisible(true);
  };

  const openEditModal = (item: MenuItem) => {
    setEditingItem(item);
    setOfferModalDefaultMode(false);
    setEditModalVisible(true);
  };

  const openEditOfferModal = (item: MenuItem) => {
    setEditingItem(item);
    setOfferModalDefaultMode(true);
    setEditModalVisible(true);
  };

  const closeEditModal = () => {
    setEditModalVisible(false);
    setOfferModalDefaultMode(false);
    setEditingItem(null);
  };

  const handleSaveProduct = async (values: ProductFormValues, id?: string) => {
    setSavingProduct(true);
    try {
      const parsedOriginalPrice = values.originalPrice.trim() ? Number(values.originalPrice) : undefined;
      const parsedDiscountPercent = values.discountPercent.trim() ? Number(values.discountPercent) : undefined;
      const payload = {
        name: values.name.trim(),
        category: values.category,
        flavor: values.flavor.trim(),
        description: values.description.trim() || undefined,
        price: Number(values.price),
        originalPrice: parsedOriginalPrice !== undefined ? parsedOriginalPrice : null,
        discountPercent: parsedDiscountPercent !== undefined ? parsedDiscountPercent : null,
        imageUrl: values.imageUrl.trim() || undefined,
        rating: values.rating.trim() ? Number(values.rating) : undefined,
        isSpecialOffer: values.isSpecialOffer || values.category === 'special-offer',
        offerTag: values.offerTag.trim() || undefined,
        inStock: values.inStock,
        isActive: values.isActive,
        isArchived: values.isArchived,
      };

      const url = id ? `${apiUrl}/api/menu/${id}` : `${apiUrl}/api/menu`;
      const method = id ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: adminHeaders,
        body: JSON.stringify(payload),
      });
      const json = await res.json();

      if (json.success) {
        // Update local state
        if (id) {
          setMenuItems((prev) => prev.map((m) => (m.id === id ? json.data : m)));
        } else {
          setMenuItems((prev) => [...prev, json.data]);
        }
        Alert.alert('✅ Success', id ? t('adminProductSaved') : t('adminProductCreated'));
        closeEditModal();
      } else {
        Alert.alert('Error', json.message || 'Could not save product.');
      }
    } catch {
      Alert.alert('Connection Error', 'Failed to save product. Check your connection.');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleActive = async (item: MenuItem) => {
    const newActive = item.isActive === false; // toggle: if false -> true, else -> false
    setMenuItems((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, isActive: newActive } : m))
    );
    try {
      await fetch(`${apiUrl}/api/menu/${item.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ isActive: newActive }),
      });
    } catch {
      setMenuItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, isActive: !newActive } : m))
      );
      Alert.alert('Connection Error', 'Could not update active status.');
    }
  };

  const handleToggleArchive = async (item: MenuItem) => {
    const newArchived = !item.isArchived;
    setMenuItems((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, isArchived: newArchived } : m))
    );
    try {
      await fetch(`${apiUrl}/api/menu/${item.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ isArchived: newArchived }),
      });
      Alert.alert(
        newArchived ? '📁 Product Archived' : '📂 Product Restored',
        `"${item.name}" has been ${newArchived ? 'archived' : 'restored to active catalog'}.`
      );
    } catch {
      setMenuItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, isArchived: !newArchived } : m))
      );
      Alert.alert('Connection Error', 'Could not update archive status.');
    }
  };

  const handleDeleteProduct = (id: string) => {
    const item = menuItems.find((m) => m.id === id);
    if (!item) return;

    Alert.alert(
      'Product Options',
      `Manage "${item.name}":`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: item.isArchived ? '📂 Unarchive' : '📁 Archive Product',
          onPress: () => handleToggleArchive(item),
        },
        {
          text: '🗑️ Delete Permanently',
          style: 'destructive',
          onPress: async () => {
            try {
              await fetch(`${apiUrl}/api/menu/${id}`, { method: 'DELETE', headers: adminHeaders });
            } catch {}
            setMenuItems((prev) => prev.filter((m) => m.id !== id));
            Alert.alert('🗑️', t('adminProductDeleted'));
          },
        },
      ],
      { cancelable: true }
    );
  };

  const handleToggleStock = async (item: MenuItem) => {
    const newStock = !item.inStock;
    // Optimistic update
    setMenuItems((prev) =>
      prev.map((m) => (m.id === item.id ? { ...m, inStock: newStock } : m))
    );
    try {
      await fetch(`${apiUrl}/api/menu/${item.id}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({ inStock: newStock }),
      });
    } catch {
      // Revert on error
      setMenuItems((prev) =>
        prev.map((m) => (m.id === item.id ? { ...m, inStock: !newStock } : m))
      );
      Alert.alert('Connection Error', 'Could not update stock status.');
    }
  };

  // ── Logout ───────────────────────────────────────────────────────────────────
  const handleLogout = () => {
    Alert.alert('Exit Admin Panel', 'Log out and return to the main app?', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: onLogout },
    ]);
  };

  // ── Filtered orders ──────────────────────────────────────────────────────────
  const filteredOrders = orders.filter((o) => {
    const matchesFilter = activeFilter === 'all' || o.status === activeFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      o.id.toLowerCase().includes(q) ||
      o.phoneNumber.toLowerCase().includes(q) ||
      (o.customerName || '').toLowerCase().includes(q) ||
      o.items.some((i) => i.name.toLowerCase().includes(q) || (i.flavor || '').toLowerCase().includes(q));
    // Date filter
    const now = new Date();
    const orderDate = new Date(o.createdAt);
    let matchesDate = true;
    if (dateFilter === 'today') {
      matchesDate =
        orderDate.getDate() === now.getDate() &&
        orderDate.getMonth() === now.getMonth() &&
        orderDate.getFullYear() === now.getFullYear();
    } else if (dateFilter === '7days') {
      const diff = (now.getTime() - orderDate.getTime()) / (1000 * 60 * 60 * 24);
      matchesDate = diff <= 7;
    } else if (dateFilter === 'month') {
      matchesDate =
        orderDate.getMonth() === now.getMonth() &&
        orderDate.getFullYear() === now.getFullYear();
    }
    return matchesFilter && matchesSearch && matchesDate;
  });

  const totalOrderPages = Math.max(1, Math.ceil(filteredOrders.length / ORDERS_PER_PAGE));
  const paginatedOrders = filteredOrders.slice(
    (orderPage - 1) * ORDERS_PER_PAGE,
    orderPage * ORDERS_PER_PAGE
  );

  const orderCounts: Record<FilterTab, number> = {
    all: orders.length,
    pending: orders.filter((o) => o.status === 'pending').length,
    accepted: orders.filter((o) => o.status === 'accepted').length,
    preparing: orders.filter((o) => o.status === 'preparing').length,
    ready: orders.filter((o) => o.status === 'ready').length,
    'out-for-delivery': orders.filter((o) => o.status === 'out-for-delivery').length,
    completed: orders.filter((o) => o.status === 'completed').length,
    rejected: orders.filter((o) => o.status === 'rejected' || o.status === 'cancelled').length,
  };

  // ── Filtered products ────────────────────────────────────────────────────────
  const filteredProducts = menuItems.filter((m) => {
    const matchesCat =
      categoryFilter === 'all'
        ? true
        : categoryFilter === 'special-offer'
        ? m.category === 'special-offer' || m.isSpecialOffer
        : m.category === categoryFilter;

    let matchesStatus = true;
    if (productStatusFilter === 'active') {
      matchesStatus = m.isActive !== false && !m.isArchived;
    } else if (productStatusFilter === 'inactive') {
      matchesStatus = m.isActive === false && !m.isArchived;
    } else if (productStatusFilter === 'archived') {
      matchesStatus = !!m.isArchived;
    }

    const q = productSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.flavor.toLowerCase().includes(q) ||
      (m.description || '').toLowerCase().includes(q);

    return matchesCat && matchesStatus && matchesSearch;
  });

  const productCounts: Record<CategoryFilter, number> = {
    all: menuItems.length,
    'ice-cream': menuItems.filter((m) => m.category === 'ice-cream').length,
    pancake: menuItems.filter((m) => m.category === 'pancake').length,
    topping: menuItems.filter((m) => m.category === 'topping').length,
    drink: menuItems.filter((m) => m.category === 'drink').length,
    'special-offer': menuItems.filter((m) => m.category === 'special-offer' || m.isSpecialOffer).length,
    combo: menuItems.filter((m) => m.category === 'combo').length,
  };

  // ── Revenue / stats ──────────────────────────────────────────────────────────
  const totalRevenue = orders
    .filter((o) => o.status === 'completed' || o.status === 'received' || o.paymentStatus === 'paid')
    .reduce((sum, o) => sum + o.totalAmount, 0);

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <View style={[tw`flex-1 bg-vanillaCream`]}>
      <RNStatusBar barStyle="dark-content" />

      {/* ══════════════════ HEADER ══════════════════ */}
      <View
        style={[
          tw`bg-white border-b border-vanillaCreamDark px-5 pb-3`,
          { paddingTop: topInset },
        ]}
      >
        <View style={tw`flex-row justify-between items-center`}>
          <View style={tw`flex-row items-center gap-2.5 flex-1`}>
            <View style={tw`w-9 h-9 rounded-xl bg-strawberryPink items-center justify-center shadow-sm`}>
              <Ionicons name="shield-checkmark" size={20} color={COLORS.white} />
            </View>
            <View style={tw`flex-1`}>
              <Text style={tw`text-base font-black text-chocolateBrown`}>
                {t('adminPortal')}
              </Text>
              <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                {adminName} · Manager
              </Text>
            </View>
          </View>

          <View style={tw`flex-row items-center gap-2`}>
            <LanguageSelector />
            {/* Notification Bell with Unread Badge */}
            <TouchableOpacity
              style={tw`w-9 h-9 rounded-xl bg-vanillaCream border border-vanillaCreamDark items-center justify-center relative`}
              onPress={() => setNotifsModalVisible(true)}
              activeOpacity={0.7}
            >
              <Ionicons
                name={unreadNotifCount > 0 ? 'notifications' : 'notifications-outline'}
                size={18}
                color={unreadNotifCount > 0 ? COLORS.strawberryPink : COLORS.chocolateBrown}
              />
              {unreadNotifCount > 0 && (
                <View
                  style={[
                    tw`absolute -top-1 -right-1 min-w-[17px] h-[17px] bg-red-600 rounded-full items-center justify-center px-1 border-2 border-white`,
                    { elevation: 3 },
                  ]}
                >
                  <Text style={tw`text-[9px] font-black text-white leading-none`}>
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={tw`w-9 h-9 rounded-xl bg-vanillaCream border border-vanillaCreamDark items-center justify-center`}
              onPress={() => {
                fetchOrders();
                fetchMenu();
                fetchAnalytics(chartPeriod, chartDays);
                fetchNotifications();
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="refresh-outline" size={18} color={COLORS.chocolateBrown} />
            </TouchableOpacity>
            <TouchableOpacity
              style={tw`w-9 h-9 rounded-xl bg-red-50 border border-red-200 items-center justify-center`}
              onPress={handleLogout}
              activeOpacity={0.7}
            >
              <Ionicons name="log-out-outline" size={18} color="#DC2626" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Revenue pill */}
        <View style={tw`flex-row items-center gap-2 mt-2.5`}>
          <View style={tw`flex-1 bg-pistachioGreenLight border border-pistachioGreen rounded-xl px-3 py-2 flex-row items-center justify-between`}>
            <View style={tw`flex-row items-center gap-1.5`}>
              <Ionicons name="wallet-outline" size={14} color={COLORS.pistachioGreen} />
              <Text style={tw`text-[10px] font-black text-chocolateBrownMuted uppercase tracking-wider`}>
                Revenue
              </Text>
            </View>
            <Text style={tw`text-sm font-black text-chocolateBrown`}>
              {((analytics?.statistics?.totalRevenue ?? totalRevenue) || 0).toLocaleString()} XAF
            </Text>
          </View>
          <View style={tw`flex-1 bg-butterYellowLight border border-butterYellow rounded-xl px-3 py-2 flex-row items-center justify-between`}>
            <View style={tw`flex-row items-center gap-1.5`}>
              <Ionicons name="receipt-outline" size={14} color="#B45309" />
              <Text style={tw`text-[10px] font-black text-amber-800 uppercase tracking-wider`}>
                Orders
              </Text>
            </View>
            <Text style={tw`text-sm font-black text-chocolateBrown`}>
              {analytics?.statistics?.totalOrders ?? orderCounts.all}
            </Text>
          </View>
        </View>
      </View>

      {/* ══════════════════ TAB SWITCHER ══════════════════ */}
      <View style={tw`bg-white border-b border-vanillaCreamDark`}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={tw`flex-row px-1`}>
          {(['overview', 'orders', 'products', 'daily-menu', 'payments', 'customers', 'settings'] as AdminTab[]).map((tab) => {
            const active = adminTab === tab;
            const iconName =
              tab === 'overview'
                ? 'bar-chart-outline'
                : tab === 'orders'
                ? 'receipt-outline'
                : tab === 'products'
                ? 'ice-cream-outline'
                : tab === 'daily-menu'
                ? 'calendar-outline'
                : tab === 'payments'
                ? 'card-outline'
                : tab === 'customers'
                ? 'people-outline'
                : 'settings-outline';
            const tabLabel =
              tab === 'overview'
                ? t('adminOverviewTab')
                : tab === 'orders'
                ? t('adminOrdersTab')
                : tab === 'products'
                ? t('adminProductsTab')
                : tab === 'daily-menu'
                ? 'Daily Menu'
                : tab === 'payments'
                ? 'Payments'
                : tab === 'customers'
                ? 'Customers'
                : 'Settings';
            return (
              <TouchableOpacity
                key={tab}
                style={tw`items-center py-3 px-4 flex-row justify-center gap-1.5`}
                onPress={() => setAdminTab(tab)}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={iconName as any}
                  size={16}
                  color={active ? COLORS.strawberryPink : COLORS.chocolateBrownMuted}
                />
                <Text
                  style={[
                    tw`text-xs font-black`,
                    active ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                  ]}
                >
                  {tabLabel}
                </Text>
                {active && (
                  <View style={tw`absolute bottom-0 left-2 right-2 h-0.5 bg-strawberryPink rounded-full`} />
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* ══════════════════ OVERVIEW & SALES DASHBOARD TAB ══════════════════ */}
      {adminTab === 'overview' && (
        <ScrollView
          style={tw`flex-1 bg-vanillaCream`}
          contentContainerStyle={tw`px-5 pt-4 pb-14`}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={analyticsLoading}
              onRefresh={() => {
                fetchAnalytics(chartPeriod, chartDays);
                fetchOrders(true);
              }}
              colors={[COLORS.strawberryPink]}
              tintColor={COLORS.strawberryPink}
            />
          }
        >
          {/* Subtitle & Supabase live sync indicator */}
          <View style={tw`flex-row items-center justify-between mb-4`}>
            <View style={tw`flex-1 mr-2`}>
              <Text style={tw`text-lg font-black text-chocolateBrown`}>
                {t('dashboardOverviewTitle')}
              </Text>
              <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                {t('dashboardOverviewSubtitle')}
              </Text>
            </View>
            <View style={tw`flex-row items-center gap-1 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-full`}>
              <View style={tw`w-2 h-2 rounded-full bg-emerald-500`} />
              <Text style={tw`text-[10px] font-black text-emerald-800`}>
                {t('liveSyncBadge')}
              </Text>
            </View>
          </View>

          {/* ── SALES STATISTICS (8 Metrics) ── */}
          <View style={tw`mb-5`}>
            <View style={tw`flex-row items-center gap-1.5 mb-2.5`}>
              <Ionicons name="stats-chart" size={15} color={COLORS.strawberryPink} />
              <Text style={tw`text-xs font-black uppercase tracking-wider text-chocolateBrown`}>
                {t('salesStatsSection')}
              </Text>
            </View>

            <View style={tw`flex-row flex-wrap gap-2.5`}>
              {/* 1. Total sales for today */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-emerald-200 shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-emerald-100 items-center justify-center`}>
                    <Ionicons name="today-outline" size={15} color="#059669" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded`}>
                    Today
                  </Text>
                </View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {((analytics?.statistics?.salesToday ?? computedStats.salesToday) || 0).toLocaleString()} XAF
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('salesToday')}
                </Text>
              </View>

              {/* 2. Total sales for the week */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-sky-200 shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-sky-100 items-center justify-center`}>
                    <Ionicons name="calendar-outline" size={15} color="#0284C7" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-sky-700 bg-sky-50 px-1.5 py-0.5 rounded`}>
                    7 Days
                  </Text>
                </View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {((analytics?.statistics?.salesThisWeek ?? computedStats.salesThisWeek) || 0).toLocaleString()} XAF
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('salesThisWeek')}
                </Text>
              </View>

              {/* 3. Total sales for the month */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-purple-200 shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-purple-100 items-center justify-center`}>
                    <Ionicons name="calendar-number-outline" size={15} color="#7C3AED" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded`}>
                    30 Days
                  </Text>
                </View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {((analytics?.statistics?.salesThisMonth ?? computedStats.salesThisMonth) || 0).toLocaleString()} XAF
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('salesThisMonth')}
                </Text>
              </View>

              {/* 4. Total revenue from successful payments */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-strawberryPink shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-strawberryPinkLight items-center justify-center`}>
                    <Ionicons name="wallet-outline" size={15} color={COLORS.strawberryPink} />
                  </View>
                  <Text style={tw`text-[10px] font-black text-strawberryPink bg-strawberryPinkLight px-1.5 py-0.5 rounded`}>
                    Paid
                  </Text>
                </View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {((analytics?.statistics?.totalRevenue ?? totalRevenue) || 0).toLocaleString()} XAF
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`} numberOfLines={1}>
                  {t('totalRevenueTitle')}
                </Text>
              </View>

              {/* 5. Total number of orders */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-amber-200 shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-amber-100 items-center justify-center`}>
                    <Ionicons name="receipt-outline" size={15} color="#B45309" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded`}>
                    Volume
                  </Text>
                </View>
                <Text style={tw`text-xl font-black text-chocolateBrown`}>
                  {analytics?.statistics?.totalOrders ?? orderCounts.all}
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('totalOrdersMetric')}
                </Text>
              </View>

              {/* 6. Number of pending orders */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-butterYellow shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-butterYellowLight items-center justify-center`}>
                    <Ionicons name="time-outline" size={15} color="#D97706" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded`}>
                    Action
                  </Text>
                </View>
                <Text style={tw`text-xl font-black text-amber-600`}>
                  {analytics?.statistics?.pendingOrders ?? orderCounts.pending}
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('pendingOrdersMetric')}
                </Text>
              </View>

              {/* 7. Number of completed orders */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-pistachioGreen shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-pistachioGreenLight items-center justify-center`}>
                    <Ionicons name="checkmark-done-circle-outline" size={15} color={COLORS.pistachioGreen} />
                  </View>
                  <Text style={tw`text-[10px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded`}>
                    Done
                  </Text>
                </View>
                <Text style={tw`text-xl font-black text-emerald-600`}>
                  {analytics?.statistics?.completedOrders ?? orderCounts.completed}
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('completedOrdersMetric')}
                </Text>
              </View>

              {/* 8. Number of registered customers */}
              <View style={[tw`bg-white rounded-2xl p-3.5 border border-indigo-200 shadow-sm`, { width: '48%' }]}>
                <View style={tw`flex-row items-center justify-between mb-1.5`}>
                  <View style={tw`w-7 h-7 rounded-lg bg-indigo-100 items-center justify-center`}>
                    <Ionicons name="people-outline" size={15} color="#4F46E5" />
                  </View>
                  <Text style={tw`text-[10px] font-black text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded`}>
                    Users
                  </Text>
                </View>
                <Text style={tw`text-xl font-black text-chocolateBrown`}>
                  {analytics?.statistics?.registeredCustomers ?? 18}
                </Text>
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted mt-0.5`}>
                  {t('registeredCustomersMetric')}
                </Text>
              </View>
            </View>
          </View>

          {/* ── SALES CHART (Daily, Weekly, Monthly + Date Range Filters) ── */}
          <View style={tw`bg-white rounded-3xl p-5 border border-vanillaCreamDark shadow-lg mb-4`}>
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <View>
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  {t('salesChartSection')}
                </Text>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  {t('tapBarHint')}
                </Text>
              </View>
              <Ionicons name="trending-up-outline" size={20} color={COLORS.strawberryPink} />
            </View>

            {/* Period Selector: Daily / Weekly / Monthly */}
            <View style={tw`flex-row bg-vanillaCream p-1 rounded-2xl mb-3 border border-vanillaCreamDark`}>
              {(['daily', 'weekly', 'monthly'] as const).map((p) => {
                const active = chartPeriod === p;
                const label =
                  p === 'daily'
                    ? t('chartDaily')
                    : p === 'weekly'
                    ? t('chartWeekly')
                    : t('chartMonthly');
                return (
                  <TouchableOpacity
                    key={p}
                    onPress={() => {
                      setChartPeriod(p);
                      setSelectedBar(null);
                    }}
                    style={[
                      tw`flex-1 py-2 rounded-xl items-center`,
                      active ? tw`bg-strawberryPink shadow-sm` : tw`bg-transparent`,
                    ]}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        tw`text-xs font-black`,
                        active ? tw`text-chocolateBrown` : tw`text-chocolateBrownMuted`,
                      ]}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Date Range Quick Filter for Daily period (7D vs 14D) */}
            {chartPeriod === 'daily' && (
              <View style={tw`flex-row items-center justify-end gap-1.5 mb-3`}>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Range:</Text>
                {[7, 14].map((d) => (
                  <TouchableOpacity
                    key={d}
                    onPress={() => {
                      setChartDays(d);
                      fetchAnalytics('daily', d, true);
                    }}
                    style={[
                      tw`px-2.5 py-1 rounded-lg border`,
                      chartDays === d
                        ? tw`bg-chocolateBrown border-chocolateBrown`
                        : tw`bg-white border-vanillaCreamDark`,
                    ]}
                  >
                    <Text
                      style={[
                        tw`text-[10px] font-black`,
                        chartDays === d ? tw`text-white` : tw`text-chocolateBrown`,
                      ]}
                    >
                      {d} Days
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Period Highlights Banner */}
            <View style={tw`flex-row items-center justify-between bg-vanillaCream rounded-2xl p-3 border border-vanillaCreamDark mb-3`}>
              <View>
                <Text style={tw`text-[10px] font-black uppercase text-chocolateBrownMuted`}>
                  {t('chartPeriodRevenue')}
                </Text>
                <Text style={tw`text-base font-black text-chocolateBrown mt-0.5`}>
                  {((analytics?.chart?.totalPeriodRevenue ?? 0) || 0).toLocaleString()} XAF
                </Text>
              </View>

              <View style={tw`items-end`}>
                <Text style={tw`text-[10px] font-black uppercase text-chocolateBrownMuted`}>
                  {t('chartPeakPeriod')}
                </Text>
                <View style={tw`flex-row items-center gap-1 mt-0.5`}>
                  <Ionicons name="sparkles" size={12} color={COLORS.strawberryPink} />
                  <Text style={tw`text-xs font-black text-strawberryPink`}>
                    {analytics?.chart?.highestRevenueDay || '—'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Interactive Bar Chart Visualization */}
            {analyticsLoading && !analytics ? (
              <View style={tw`h-44 items-center justify-center`}>
                <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                <Text style={tw`text-xs font-semibold text-chocolateBrownMuted mt-2`}>
                  Loading Supabase sales data...
                </Text>
              </View>
            ) : (
              <View style={tw`pt-1`}>
                <View style={tw`h-44 flex-row items-end justify-between px-1 border-b border-vanillaCreamDark pb-1`}>
                  {chartPoints.map((point, index) => {
                    const maxRev = Math.max(...chartPoints.map((p) => p.revenue), 1);
                    const barHeightPct = Math.max(Math.round((point.revenue / maxRev) * 100), 12);
                    const isSelected = selectedBar?.label === point.label;
                    const isHighest = point.label === analytics?.chart?.highestRevenueDay;

                    return (
                      <TouchableOpacity
                        key={`${point.label}-${index}`}
                        onPress={() => setSelectedBar(point)}
                        style={tw`items-center flex-1 mx-0.5`}
                        activeOpacity={0.7}
                      >
                        {/* Value tag */}
                        <Text style={tw`text-[9px] font-black text-chocolateBrownMuted mb-1`} numberOfLines={1}>
                          {point.revenue > 0 ? `${Math.round(point.revenue / 1000)}k` : '0'}
                        </Text>

                        {/* Bar */}
                        <View
                          style={[
                            tw`w-full max-w-[28px] rounded-t-xl`,
                            { height: `${barHeightPct}%` },
                            isSelected
                              ? tw`bg-chocolateBrown border-2 border-strawberryPink`
                              : isHighest
                              ? tw`bg-strawberryPink border border-white shadow-sm`
                              : tw`bg-butterYellowLight border border-butterYellow`,
                          ]}
                        />

                        {/* Label */}
                        <Text
                          style={[
                            tw`text-[10px] mt-1.5 font-bold`,
                            isSelected
                              ? tw`text-chocolateBrown font-black`
                              : tw`text-chocolateBrownMuted`,
                          ]}
                          numberOfLines={1}
                        >
                          {point.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Selected Bar Details Pill */}
                {selectedBar && (
                  <View style={tw`mt-3 bg-white p-3 rounded-2xl border border-strawberryPinkLight flex-row items-center justify-between shadow-sm`}>
                    <View>
                      <Text style={tw`text-xs font-bold text-chocolateBrownMuted`}>
                        📅 {selectedBar.fullDate || selectedBar.label}
                      </Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown mt-0.5`}>
                        {selectedBar.revenue.toLocaleString()} XAF
                      </Text>
                    </View>
                    <View style={tw`bg-strawberryPinkLight px-3 py-1.5 rounded-xl border border-strawberryPink`}>
                      <Text style={tw`text-xs font-black text-chocolateBrown`}>
                        📦 {selectedBar.ordersCount} {selectedBar.ordersCount === 1 ? 'order' : 'orders'}
                      </Text>
                    </View>
                  </View>
                )}
              </View>
            )}
          </View>

          {/* ── SECTION 3: Recent Customer Orders ── */}
          <View style={tw`bg-white rounded-3xl p-5 border border-vanillaCreamDark shadow-lg mb-6`}>
            {/* Header: Title, Subtitle, and "View All Orders" button */}
            <View style={tw`flex-row items-center justify-between mb-4`}>
              <View style={tw`flex-1 mr-2`}>
                <View style={tw`flex-row items-center gap-1.5`}>
                  <Ionicons name="receipt" size={17} color={COLORS.strawberryPink} />
                  <Text style={tw`text-base font-black text-chocolateBrown`}>
                    {t('recentOrdersTitle')}
                  </Text>
                </View>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  {t('recentOrdersSubtitle')}
                </Text>
              </View>

              <TouchableOpacity
                onPress={() => setAdminTab('orders')}
                style={tw`flex-row items-center gap-1 bg-vanillaCream px-3 py-1.5 rounded-full border border-vanillaCreamDark`}
                activeOpacity={0.7}
              >
                <Text style={tw`text-xs font-black text-strawberryPink`}>
                  {t('viewAllOrdersBtn')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* List of Latest Orders (Top 5) */}
            {orders.length === 0 ? (
              <View style={tw`items-center justify-center py-8 bg-vanillaCream rounded-2xl border border-dashed border-vanillaCreamDark`}>
                <Text style={tw`text-2xl mb-1`}>🍦</Text>
                <Text style={tw`text-xs font-bold text-chocolateBrown`}>No orders placed yet</Text>
              </View>
            ) : (
              <View style={tw`gap-3`}>
                {orders.slice(0, 5).map((order) => {
                  const sc = statusColor(order.status);
                  const isPaid = order.paymentStatus === 'paid' || order.status === 'accepted' || order.status === 'completed' || order.status === 'approved' || order.status === 'received';
                  const customerDisplayName = order.customerName || (order.phoneNumber ? `Customer (${order.phoneNumber.slice(-4)})` : 'Customer');

                  return (
                    <View
                      key={order.id}
                      style={tw`bg-vanillaCream rounded-2xl p-3.5 border border-vanillaCreamDark`}
                    >
                      {/* Top Row: Order ID, Time, and Status Badges */}
                      <View style={tw`flex-row items-center justify-between mb-2`}>
                        <View style={tw`flex-row items-center gap-2`}>
                          <Text style={tw`text-sm font-black text-chocolateBrown`}>
                            {order.id}
                          </Text>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted font-medium`}>
                            {formatTime(order.createdAt)} · {formatDate(order.createdAt)}
                          </Text>
                        </View>

                        <View style={tw`flex-row items-center gap-1.5`}>
                          {/* Payment Status Pill */}
                          <View
                            style={[
                              tw`px-2 py-0.5 rounded-md border`,
                              isPaid
                                ? tw`bg-emerald-50 border-emerald-300`
                                : tw`bg-amber-50 border-amber-300`,
                            ]}
                          >
                            <Text
                              style={[
                                tw`text-[10px] font-black`,
                                isPaid ? tw`text-emerald-700` : tw`text-amber-700`,
                              ]}
                            >
                              {isPaid ? t('paymentPaidBadge') : t('paymentPendingBadge')}
                            </Text>
                          </View>

                          {/* Order Status Pill */}
                          <View
                            style={[
                              tw`flex-row items-center gap-1 px-2 py-0.5 rounded-md border`,
                              sc.bg,
                              sc.border,
                            ]}
                          >
                            <Ionicons name={sc.icon as any} size={11} color={sc.iconColor} />
                            <Text style={[tw`text-[10px] font-black`, sc.text]}>
                              {sc.label}
                            </Text>
                          </View>
                        </View>
                      </View>

                      {/* Customer Name & Phone */}
                      <View style={tw`flex-row items-center justify-between mb-2`}>
                        <View style={tw`flex-row items-center gap-1.5`}>
                          <Ionicons name="person-circle-outline" size={15} color={COLORS.chocolateBrownMuted} />
                          <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                            {customerDisplayName}
                          </Text>
                        </View>
                        <Text style={tw`text-[11px] font-bold text-chocolateBrownMuted`}>
                          📱 {order.phoneNumber}
                        </Text>
                      </View>

                      {/* Ordered Products */}
                      <View style={tw`bg-white rounded-xl p-2.5 border border-vanillaCreamDark mb-2`}>
                        <Text style={tw`text-[10px] font-black uppercase text-chocolateBrownMuted mb-1`}>
                          {t('productsOrderedLabel')}:
                        </Text>
                        {order.items.map((item, idx) => (
                          <View key={idx} style={tw`flex-row items-center justify-between py-0.5`}>
                            <Text style={tw`text-xs font-bold text-chocolateBrown flex-1 mr-2`} numberOfLines={1}>
                              {item.quantity}x {item.name} {item.flavor ? `(${item.flavor})` : ''}
                            </Text>
                            <Text style={tw`text-xs font-semibold text-chocolateBrownMuted`}>
                              {(item.price * item.quantity).toLocaleString()} XAF
                            </Text>
                          </View>
                        ))}
                      </View>

                      {/* Bottom Row: Payment Method & Total Amount */}
                      <View style={tw`flex-row items-center justify-between pt-1`}>
                        <View style={tw`flex-row items-center gap-1.5`}>
                          <Ionicons
                            name={order.paymentMethod === 'mtn-momo' ? 'phone-portrait-outline' : 'card-outline'}
                            size={13}
                            color={COLORS.chocolateBrownMuted}
                          />
                          <Text style={tw`text-[11px] font-black uppercase text-chocolateBrownLight`}>
                            {order.paymentMethod === 'mtn-momo' ? 'MTN MoMo' : 'Orange Money'}
                          </Text>
                        </View>

                        <View style={tw`flex-row items-center gap-1`}>
                          <Text style={tw`text-xs font-bold text-chocolateBrownMuted`}>
                            {t('orderAmountLabel')}:
                          </Text>
                          <Text style={tw`text-sm font-black text-chocolateBrown`}>
                            {order.totalAmount.toLocaleString()} XAF
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                })}

                {/* Bottom shortcut: View all orders */}
                <TouchableOpacity
                  onPress={() => setAdminTab('orders')}
                  style={tw`w-full bg-vanillaCream border border-vanillaCreamDark py-3 rounded-2xl items-center justify-center flex-row gap-2 mt-1`}
                  activeOpacity={0.7}
                >
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>
                    {t('viewAllOrdersBtn')}
                  </Text>
                  <Ionicons name="arrow-forward" size={14} color={COLORS.chocolateBrown} />
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* ── SECTION 4: Notifications Overview ── */}
          <View style={tw`bg-white rounded-3xl p-5 border border-vanillaCreamDark shadow-lg mb-6`}>
            {/* Header: Bell Icon, Title, and Unread Count badge */}
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <View style={tw`flex-row items-center gap-2 flex-1 mr-2`}>
                <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center border border-strawberryPink`}>
                  <Ionicons name="notifications" size={16} color={COLORS.strawberryPink} />
                </View>
                <View style={tw`flex-1`}>
                  <View style={tw`flex-row items-center gap-1.5`}>
                    <Text style={tw`text-base font-black text-chocolateBrown`}>
                      {t('notificationsTitle')}
                    </Text>
                    {unreadNotifCount > 0 && (
                      <View style={tw`bg-red-100 border border-red-300 px-2 py-0.5 rounded-full`}>
                        <Text style={tw`text-[10px] font-black text-red-700`}>
                          {unreadNotifCount} {t('unreadCountBadge')}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`} numberOfLines={1}>
                    {t('notificationsSubtitle')}
                  </Text>
                </View>
              </View>

              {unreadNotifCount > 0 && (
                <TouchableOpacity
                  onPress={handleMarkAllNotifsAsRead}
                  style={tw`bg-vanillaCream border border-vanillaCreamDark px-2.5 py-1.5 rounded-xl`}
                  activeOpacity={0.7}
                >
                  <Text style={tw`text-[11px] font-bold text-strawberryPink`}>
                    {t('markAllAsReadBtn')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Filter Tabs: All vs Unread */}
            <View style={tw`flex-row bg-vanillaCream p-1 rounded-xl mb-3 border border-vanillaCreamDark`}>
              {(['all', 'unread'] as const).map((f) => {
                const active = notifFilter === f;
                const count = f === 'unread' ? unreadNotifCount : notifications.length;
                return (
                  <TouchableOpacity
                    key={f}
                    onPress={() => setNotifFilter(f)}
                    style={[
                      tw`flex-1 py-1.5 rounded-lg items-center`,
                      active ? tw`bg-white shadow-sm` : tw`bg-transparent`,
                    ]}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        tw`text-xs font-black capitalize`,
                        active ? tw`text-chocolateBrown` : tw`text-chocolateBrownMuted`,
                      ]}
                    >
                      {f === 'all' ? t('filterAllNotifs') : t('filterUnreadNotifs')} ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Notification List */}
            {displayedNotifications.length === 0 ? (
              <View style={tw`items-center justify-center py-6 bg-vanillaCream rounded-2xl border border-dashed border-vanillaCreamDark`}>
                <Text style={tw`text-2xl mb-1`}>🎉</Text>
                <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                  {t('allNotificationsRead')}
                </Text>
              </View>
            ) : (
              <View style={tw`gap-2.5`}>
                {displayedNotifications.map((n) => {
                  const getNotifStyle = (type: AdminNotification['type']) => {
                    switch (type) {
                      case 'order':
                        return { icon: 'receipt-outline', bg: 'bg-amber-100', border: 'border-amber-300', text: 'text-amber-800' };
                      case 'payment':
                        return { icon: 'wallet-outline', bg: 'bg-emerald-100', border: 'border-emerald-300', text: 'text-emerald-800' };
                      case 'stock':
                        return { icon: 'alert-circle-outline', bg: 'bg-rose-100', border: 'border-rose-300', text: 'text-rose-800' };
                      case 'customer':
                        return { icon: 'person-add-outline', bg: 'bg-indigo-100', border: 'border-indigo-300', text: 'text-indigo-800' };
                      case 'milestone':
                        return { icon: 'trophy-outline', bg: 'bg-yellow-100', border: 'border-yellow-400', text: 'text-yellow-900' };
                      default:
                        return { icon: 'notifications-outline', bg: 'bg-slate-100', border: 'border-slate-300', text: 'text-slate-800' };
                    }
                  };

                  const ns = getNotifStyle(n.type);

                  return (
                    <TouchableOpacity
                      key={n.id}
                      onPress={() => {
                        if (!n.read) handleMarkNotifAsRead(n.id);
                        if (n.orderId) {
                          setSearchQuery(n.orderId);
                          setAdminTab('orders');
                        }
                      }}
                      style={[
                        tw`p-3 rounded-2xl border flex-row items-start gap-3`,
                        n.read
                          ? tw`bg-vanillaCream/50 border-vanillaCreamDark opacity-80`
                          : tw`bg-white border-strawberryPinkLight shadow-sm`,
                      ]}
                      activeOpacity={0.7}
                    >
                      {/* Category Icon */}
                      <View style={[tw`w-9 h-9 rounded-xl items-center justify-center border`, tw`${ns.bg} ${ns.border}`]}>
                        <Ionicons name={ns.icon as any} size={17} color="#4A2810" />
                      </View>

                      {/* Content */}
                      <View style={tw`flex-1`}>
                        <View style={tw`flex-row items-center justify-between mb-0.5`}>
                          <Text style={[tw`text-xs font-black`, n.read ? tw`text-chocolateBrown/80` : tw`text-chocolateBrown`]}>
                            {n.title}
                          </Text>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                            {formatTime(n.createdAt)}
                          </Text>
                        </View>
                        <Text style={tw`text-xs text-chocolateBrownLight font-medium leading-4`}>
                          {n.message}
                        </Text>

                        {/* Action hint & unread dot */}
                        <View style={tw`flex-row items-center justify-between mt-2 pt-1 border-t border-vanillaCreamDark/40`}>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted font-semibold`}>
                            {n.orderId ? `Order ${n.orderId} · Tap to inspect` : 'Tap to mark read'}
                          </Text>
                          {!n.read && (
                            <View style={tw`flex-row items-center gap-1`}>
                              <View style={tw`w-2 h-2 rounded-full bg-strawberryPink`} />
                              <Text style={tw`text-[10px] font-black text-strawberryPink`}>
                                New
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {/* ══════════════════ ORDERS TAB ══════════════════ */}
      {adminTab === 'orders' && (
        <>
          {/* Last refreshed */}
          <View style={tw`px-5 pt-2.5`}>
            <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
              Last updated: {lastRefresh.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · Auto-refreshes every 15s
            </Text>
          </View>

          {/* Search bar */}
          <View style={tw`px-5 pt-2.5 pb-2`}>
            <View style={tw`flex-row items-center bg-white border border-vanillaCreamDark rounded-2xl px-3 gap-2`}>
              <Ionicons name="search-outline" size={18} color={COLORS.chocolateBrownMuted} />
              <TextInput
                style={tw`flex-1 py-2.5 text-sm text-chocolateBrown`}
                placeholder="Search order ID, phone, item…"
                placeholderTextColor={COLORS.chocolateBrownMuted}
                value={searchQuery}
                onChangeText={setSearchQuery}
                returnKeyType="search"
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Ionicons name="close-circle" size={18} color={COLORS.chocolateBrownMuted} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Filter tabs - Status */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`px-5 pb-2 gap-2`}
          >
            {([
              { key: 'all',              label: 'All',           emoji: '📋' },
              { key: 'pending',          label: 'Pending',       emoji: '⏳' },
              { key: 'accepted',         label: 'Accepted',      emoji: '✅' },
              { key: 'preparing',        label: 'Preparing',     emoji: '👨‍🍳' },
              { key: 'ready',            label: 'Ready',         emoji: '🎉' },
              { key: 'out-for-delivery', label: 'On the Way',    emoji: '🛵' },
              { key: 'completed',        label: 'Completed',     emoji: '✔️' },
              { key: 'rejected',         label: 'Rejected',      emoji: '❌' },
            ] as { key: FilterTab; label: string; emoji: string }[]).map(({ key: tab, label, emoji }) => {
              const active = tab === activeFilter;
              return (
                <TouchableOpacity
                  key={tab}
                  style={[
                    tw`flex-row items-center gap-1.5 px-3.5 py-2 rounded-full border`,
                    active
                      ? tw`bg-strawberryPink border-strawberryPink`
                      : tw`bg-white border-vanillaCreamDark`,
                  ]}
                  onPress={() => { setActiveFilter(tab); setOrderPage(1); }}
                  activeOpacity={0.7}
                >
                  <Text style={tw`text-xs`}>{emoji}</Text>
                  <Text
                    style={[
                      tw`text-xs font-black`,
                      active ? tw`text-white` : tw`text-chocolateBrown`,
                    ]}
                  >
                    {label}
                  </Text>
                  <View
                    style={[
                      tw`w-4 h-4 rounded-full items-center justify-center`,
                      active ? tw`bg-white` : tw`bg-vanillaCreamDark`,
                    ]}
                  >
                    <Text
                      style={[
                        tw`text-[10px] font-black`,
                        active ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                      ]}
                    >
                      {orderCounts[tab]}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Date filter pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`px-5 pb-3 gap-2`}
          >
            {([
              { key: 'all', label: 'All Dates' },
              { key: 'today', label: 'Today' },
              { key: '7days', label: 'Last 7 Days' },
              { key: 'month', label: 'This Month' },
            ] as { key: 'all' | 'today' | '7days' | 'month'; label: string }[]).map((d) => {
              const active = d.key === dateFilter;
              return (
                <TouchableOpacity
                  key={d.key}
                  style={[
                    tw`flex-row items-center gap-1 px-3.5 py-1.5 rounded-full border`,
                    active ? tw`bg-chocolateBrown border-chocolateBrown` : tw`bg-white border-vanillaCreamDark`,
                  ]}
                  onPress={() => { setDateFilter(d.key); setOrderPage(1); }}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="calendar-outline"
                    size={11}
                    color={active ? COLORS.white : COLORS.chocolateBrownMuted}
                  />
                  <Text style={[tw`text-[11px] font-bold`, active ? tw`text-white` : tw`text-chocolateBrownMuted`]}>
                    {d.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Order list */}
          {ordersLoading && orders.length === 0 ? (
            <View style={tw`flex-1 items-center justify-center`}>
              <ActivityIndicator size="large" color={COLORS.strawberryPink} />
              <Text style={tw`text-sm text-chocolateBrownMuted mt-3`}>Loading orders…</Text>
            </View>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={tw`px-5 pb-28`}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    setRefreshing(true);
                    fetchOrders();
                  }}
                  tintColor={COLORS.strawberryPink}
                />
              }
            >
              {filteredOrders.length === 0 ? (
                <View style={tw`items-center justify-center py-20`}>
                  <Text style={tw`text-5xl mb-4`}>
                    {activeFilter === 'pending' ? '⏳' : dateFilter !== 'all' ? '📅' : '📭'}
                  </Text>
                  <Text style={tw`text-base font-black text-chocolateBrown`}>No orders found</Text>
                  <Text style={tw`text-sm text-chocolateBrownMuted mt-1 text-center`}>
                    {searchQuery
                      ? `No results for "${searchQuery}"`
                      : dateFilter !== 'all'
                      ? 'No orders match the selected date range'
                      : `No ${activeFilter === 'all' ? '' : activeFilter + ' '}orders yet`}
                  </Text>
                </View>
              ) : (
                <>
                  {paginatedOrders.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      onUpdateStatus={handleUpdateStatus}
                      onDelete={handleDeleteOrder}
                      onViewDetails={(o) => { setSelectedOrderDetails(o); setOrderDetailsVisible(true); }}
                      loading={actionLoading === order.id}
                    />
                  ))}

                  {/* Pagination */}
                  {totalOrderPages > 1 && (
                    <View style={tw`flex-row items-center justify-between mt-2 mb-4 px-1`}>
                      <TouchableOpacity
                        style={[
                          tw`flex-row items-center gap-1.5 px-4 py-2.5 rounded-xl border`,
                          orderPage <= 1
                            ? tw`bg-vanillaCreamDark border-vanillaCreamDark opacity-50`
                            : tw`bg-white border-vanillaCreamDark`,
                        ]}
                        onPress={() => setOrderPage((p) => Math.max(1, p - 1))}
                        disabled={orderPage <= 1}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="chevron-back" size={14} color={COLORS.chocolateBrown} />
                        <Text style={tw`text-xs font-black text-chocolateBrown`}>Prev</Text>
                      </TouchableOpacity>

                      <Text style={tw`text-xs font-black text-chocolateBrownMuted`}>
                        Page {orderPage} of {totalOrderPages}
                      </Text>

                      <TouchableOpacity
                        style={[
                          tw`flex-row items-center gap-1.5 px-4 py-2.5 rounded-xl border`,
                          orderPage >= totalOrderPages
                            ? tw`bg-vanillaCreamDark border-vanillaCreamDark opacity-50`
                            : tw`bg-white border-vanillaCreamDark`,
                        ]}
                        onPress={() => setOrderPage((p) => Math.min(totalOrderPages, p + 1))}
                        disabled={orderPage >= totalOrderPages}
                        activeOpacity={0.7}
                      >
                        <Text style={tw`text-xs font-black text-chocolateBrown`}>Next</Text>
                        <Ionicons name="chevron-forward" size={14} color={COLORS.chocolateBrown} />
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
            </ScrollView>
          )}
        </>
      )}

      {/* ══════════════════ PRODUCTS TAB ══════════════════ */}
      {adminTab === 'products' && (
        <>
          {/* Section heading + Add button */}
          <View style={tw`px-5 pt-3.5 pb-2 flex-row items-center justify-between`}>
            <View style={tw`flex-1`}>
              <Text style={tw`text-base font-black text-chocolateBrown`}>
                {t('adminMenuManagement')}
              </Text>
              <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                {t('adminMenuSubtitle')}
              </Text>
            </View>
            <View style={tw`flex-row items-center gap-1.5`}>
              <TouchableOpacity
                style={tw`flex-row items-center gap-1 bg-butterYellowLight border border-butterYellow px-2.5 py-2 rounded-xl`}
                onPress={openCreateOfferModal}
                activeOpacity={0.85}
              >
                <Ionicons name="sparkles" size={13} color={COLORS.chocolateBrown} />
                <Text style={tw`text-xs font-black text-chocolateBrown`}>+ Offer</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-row items-center gap-1 bg-amber-50 border border-amber-200 px-2.5 py-2 rounded-xl`}
                onPress={() => {
                  fetchAllReviews();
                  setReviewsModalVisible(true);
                }}
                activeOpacity={0.85}
              >
                <Ionicons name="star" size={14} color="#F59E0B" />
                <Text style={tw`text-xs font-black text-amber-900`}>Reviews</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-row items-center gap-1 bg-strawberryPink px-3 py-2 rounded-xl shadow-sm`}
                onPress={openCreateModal}
                activeOpacity={0.85}
              >
                <Ionicons name="add" size={16} color={COLORS.chocolateBrown} />
                <Text style={tw`text-xs font-black text-chocolateBrown`}>
                  {t('adminAddProduct')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Search bar */}
          <View style={tw`px-5 pb-2`}>
            <View style={tw`flex-row items-center bg-white border border-vanillaCreamDark rounded-2xl px-3 gap-2`}>
              <Ionicons name="search-outline" size={18} color={COLORS.chocolateBrownMuted} />
              <TextInput
                style={tw`flex-1 py-2.5 text-sm text-chocolateBrown`}
                placeholder="Search products…"
                placeholderTextColor={COLORS.chocolateBrownMuted}
                value={productSearch}
                onChangeText={setProductSearch}
                returnKeyType="search"
              />
              {productSearch.length > 0 && (
                <TouchableOpacity onPress={() => setProductSearch('')}>
                  <Ionicons name="close-circle" size={18} color={COLORS.chocolateBrownMuted} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Category filter chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`px-5 pb-2 gap-2`}
          >
            {([
              { id: 'all', label: t('adminAllCategories'), emoji: '🍽️', count: productCounts.all },
              { id: 'ice-cream', label: t('adminCategoryIceCream'), emoji: '🍦', count: productCounts['ice-cream'] },
              { id: 'pancake', label: t('adminCategoryPancake'), emoji: '🥞', count: productCounts.pancake },
              { id: 'topping', label: 'Toppings', emoji: '🍓', count: productCounts.topping },
              { id: 'drink', label: 'Drinks', emoji: '🥤', count: productCounts.drink },
              { id: 'special-offer', label: 'Special Offers', emoji: '⭐', count: productCounts['special-offer'] },
              { id: 'combo', label: t('adminCategoryCombo'), emoji: '✨', count: productCounts.combo },
            ] as const).map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <TouchableOpacity
                  key={cat.id}
                  style={[
                    tw`flex-row items-center gap-1.5 px-3.5 py-2 rounded-full border`,
                    active
                      ? tw`bg-strawberryPink border-strawberryPink`
                      : tw`bg-white border-vanillaCreamDark`,
                  ]}
                  onPress={() => setCategoryFilter(cat.id as CategoryFilter)}
                  activeOpacity={0.7}
                >
                  <Text style={tw`text-xs`}>{cat.emoji}</Text>
                  <Text
                    style={[
                      tw`text-xs font-black`,
                      active ? tw`text-white` : tw`text-chocolateBrown`,
                    ]}
                  >
                    {cat.label}
                  </Text>
                  <View
                    style={[
                      tw`w-4 h-4 rounded-full items-center justify-center`,
                      active ? tw`bg-white` : tw`bg-vanillaCreamDark`,
                    ]}
                  >
                    <Text
                      style={[
                        tw`text-[10px] font-black`,
                        active ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                      ]}
                    >
                      {cat.count}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Status filter chips: All · Active · Inactive · Archived */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`px-5 pb-3 gap-2`}
          >
            {([
              { id: 'all', label: 'All Status' },
              { id: 'active', label: 'Active Only' },
              { id: 'inactive', label: 'Deactivated' },
              { id: 'archived', label: '📁 Archived' },
            ] as const).map((st) => {
              const active = productStatusFilter === st.id;
              return (
                <TouchableOpacity
                  key={st.id}
                  style={[
                    tw`px-3 py-1.5 rounded-full border`,
                    active ? tw`bg-chocolateBrown border-chocolateBrown` : tw`bg-white border-vanillaCreamDark`,
                  ]}
                  onPress={() => setProductStatusFilter(st.id)}
                  activeOpacity={0.7}
                >
                  <Text style={[tw`text-[11px] font-bold`, active ? tw`text-white` : tw`text-chocolateBrownMuted`]}>
                    {st.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Product list */}
          {productsLoading && menuItems.length === 0 ? (
            <View style={tw`flex-1 items-center justify-center`}>
              <ActivityIndicator size="large" color={COLORS.strawberryPink} />
              <Text style={tw`text-sm text-chocolateBrownMuted mt-3`}>Loading menu…</Text>
            </View>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={tw`px-5 pb-28`}
            >
              {filteredProducts.length === 0 ? (
                <View style={tw`items-center justify-center py-20`}>
                  <Text style={tw`text-5xl mb-4`}>🍽️</Text>
                  <Text style={tw`text-base font-black text-chocolateBrown`}>
                    {t('adminNoProducts')}
                  </Text>
                  <Text style={tw`text-sm text-chocolateBrownMuted mt-1 text-center`}>
                    {productSearch
                      ? `No results for "${productSearch}"`
                      : 'Add your first product to get started'}
                  </Text>
                </View>
              ) : (
                filteredProducts.map((item) => (
                  <ProductCard
                    key={item.id}
                    item={item}
                    onEdit={openEditModal}
                    onMakeOffer={openEditOfferModal}
                    onDelete={handleDeleteProduct}
                    onToggleStock={handleToggleStock}
                    onToggleActive={handleToggleActive}
                    onToggleArchive={handleToggleArchive}
                  />
                ))
              )}
            </ScrollView>
          )}
        </>
      )}

      {/* ══════════════════ CUSTOMER REVIEWS MODAL ══════════════════ */}
      <Modal
        visible={reviewsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setReviewsModalVisible(false)}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl max-h-[85%] border-t border-vanillaCreamDark shadow-2xl pb-8`}>
            <View style={tw`flex-row items-center justify-between px-5 py-4 border-b border-vanillaCreamDark`}>
              <View style={tw`flex-row items-center gap-2`}>
                <Ionicons name="star" size={18} color="#F59E0B" />
                <Text style={tw`text-base font-black text-chocolateBrown`}>
                  Customer Reviews ({allReviews.length})
                </Text>
              </View>
              <TouchableOpacity onPress={() => setReviewsModalVisible(false)}>
                <Ionicons name="close" size={22} color={COLORS.chocolateBrown} />
              </TouchableOpacity>
            </View>

            <ScrollView style={tw`px-5 pt-3`} showsVerticalScrollIndicator={false}>
              {reviewsLoading ? (
                <View style={tw`py-12 items-center`}>
                  <ActivityIndicator size="large" color={COLORS.strawberryPink} />
                </View>
              ) : allReviews.length === 0 ? (
                <View style={tw`py-12 items-center`}>
                  <Ionicons name="chatbubble-ellipses-outline" size={36} color={COLORS.chocolateBrownMuted} />
                  <Text style={tw`text-sm font-bold text-chocolateBrownMuted mt-2`}>
                    No customer reviews yet.
                  </Text>
                </View>
              ) : (
                allReviews.map((rev) => (
                  <View
                    key={rev.id}
                    style={tw`bg-vanillaCream rounded-2xl p-3.5 mb-3 border border-vanillaCreamDark`}
                  >
                    <View style={tw`flex-row items-center justify-between mb-1`}>
                      <Text style={tw`text-xs font-black text-chocolateBrown flex-1`} numberOfLines={1}>
                        {rev.productName || `Product #${rev.productId}`}
                      </Text>
                      <TouchableOpacity
                        onPress={() => handleDeleteReview(rev.id)}
                        style={tw`p-1 rounded-lg bg-red-50 border border-red-200`}
                      >
                        <Ionicons name="trash-outline" size={14} color="#DC2626" />
                      </TouchableOpacity>
                    </View>
                    <View style={tw`flex-row items-center gap-1 mb-1.5`}>
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Ionicons
                          key={s}
                          name={s <= rev.rating ? 'star' : 'star-outline'}
                          size={12}
                          color="#F59E0B"
                        />
                      ))}
                      <Text style={tw`text-[11px] font-bold text-chocolateBrownMuted ml-1`}>
                        by {rev.userName}
                      </Text>
                    </View>
                    <Text style={tw`text-xs text-chocolateBrownLight leading-4`}>{rev.comment}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ══════════════════ PRODUCT EDIT / CREATE MODAL ══════════════════ */}
      <ProductEditModal
        visible={editModalVisible}
        item={editingItem}
        defaultOfferMode={offerModalDefaultMode}
        onClose={closeEditModal}
        onSave={handleSaveProduct}
        saving={savingProduct}
        apiUrl={apiUrl}
        authToken={adminToken}
      />

      {/* ══════════════════ QUICK NOTIFICATIONS MODAL ══════════════════ */}
      <Modal
        visible={notifsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setNotifsModalVisible(false)}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl max-h-[85%] border-t border-vanillaCreamDark shadow-2xl pb-8`}>
            {/* Header bar */}
            <View style={tw`flex-row items-center justify-between p-5 border-b border-vanillaCreamDark`}>
              <View style={tw`flex-row items-center gap-2`}>
                <View style={tw`w-9 h-9 rounded-xl bg-strawberryPinkLight items-center justify-center border border-strawberryPink`}>
                  <Ionicons name="notifications" size={18} color={COLORS.strawberryPink} />
                </View>
                <View>
                  <Text style={tw`text-lg font-black text-chocolateBrown`}>
                    {t('notificationsTitle')}
                  </Text>
                  <Text style={tw`text-xs text-chocolateBrownMuted`}>
                    {unreadNotifCount} {t('unreadCountBadge')}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setNotifsModalVisible(false)}
                style={tw`w-8 h-8 rounded-full bg-vanillaCream items-center justify-center`}
                activeOpacity={0.7}
              >
                <Ionicons name="close" size={18} color={COLORS.chocolateBrown} />
              </TouchableOpacity>
            </View>

            {/* Quick Actions & Filter */}
            <View style={tw`flex-row items-center justify-between px-5 pt-3 pb-2`}>
              <View style={tw`flex-row gap-2`}>
                {(['all', 'unread'] as const).map((f) => (
                  <TouchableOpacity
                    key={f}
                    onPress={() => setNotifFilter(f)}
                    style={[
                      tw`px-3 py-1 rounded-full border`,
                      notifFilter === f
                        ? tw`bg-chocolateBrown border-chocolateBrown`
                        : tw`bg-vanillaCream border-vanillaCreamDark`,
                    ]}
                  >
                    <Text
                      style={[
                        tw`text-xs font-black capitalize`,
                        notifFilter === f ? tw`text-white` : tw`text-chocolateBrown`,
                      ]}
                    >
                      {f === 'all' ? t('filterAllNotifs') : t('filterUnreadNotifs')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {unreadNotifCount > 0 && (
                <TouchableOpacity onPress={handleMarkAllNotifsAsRead} activeOpacity={0.7}>
                  <Text style={tw`text-xs font-black text-strawberryPink`}>
                    {t('markAllAsReadBtn')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* Notifications List */}
            <ScrollView style={tw`px-5 pt-2`} showsVerticalScrollIndicator={false}>
              {displayedNotifications.length === 0 ? (
                <View style={tw`items-center justify-center py-12`}>
                  <Text style={tw`text-3xl mb-2`}>🎉</Text>
                  <Text style={tw`text-sm font-bold text-chocolateBrown`}>
                    {t('allNotificationsRead')}
                  </Text>
                </View>
              ) : (
                <View style={tw`gap-2.5 pb-6`}>
                  {displayedNotifications.map((n) => {
                    const getNotifStyle = (type: AdminNotification['type']) => {
                      switch (type) {
                        case 'order':
                          return { icon: 'receipt-outline', bg: 'bg-amber-100', border: 'border-amber-300' };
                        case 'payment':
                          return { icon: 'wallet-outline', bg: 'bg-emerald-100', border: 'border-emerald-300' };
                        case 'stock':
                          return { icon: 'alert-circle-outline', bg: 'bg-rose-100', border: 'border-rose-300' };
                        case 'customer':
                          return { icon: 'person-add-outline', bg: 'bg-indigo-100', border: 'border-indigo-300' };
                        case 'milestone':
                          return { icon: 'trophy-outline', bg: 'bg-yellow-100', border: 'border-yellow-400' };
                        default:
                          return { icon: 'notifications-outline', bg: 'bg-slate-100', border: 'border-slate-300' };
                      }
                    };
                    const ns = getNotifStyle(n.type);

                    return (
                      <TouchableOpacity
                        key={n.id}
                        onPress={() => {
                          if (!n.read) handleMarkNotifAsRead(n.id);
                          if (n.orderId) {
                            setNotifsModalVisible(false);
                            setSearchQuery(n.orderId);
                            setAdminTab('orders');
                          }
                        }}
                        style={[
                          tw`p-3.5 rounded-2xl border flex-row items-start gap-3`,
                          n.read
                            ? tw`bg-vanillaCream/50 border-vanillaCreamDark opacity-80`
                            : tw`bg-white border-strawberryPinkLight shadow-sm`,
                        ]}
                        activeOpacity={0.7}
                      >
                        <View style={[tw`w-9 h-9 rounded-xl items-center justify-center border`, tw`${ns.bg} ${ns.border}`]}>
                          <Ionicons name={ns.icon as any} size={17} color="#4A2810" />
                        </View>
                        <View style={tw`flex-1`}>
                          <View style={tw`flex-row items-center justify-between mb-0.5`}>
                            <Text style={[tw`text-xs font-black`, n.read ? tw`text-chocolateBrown/80` : tw`text-chocolateBrown`]}>
                              {n.title}
                            </Text>
                            <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                              {formatTime(n.createdAt)}
                            </Text>
                          </View>
                          <Text style={tw`text-xs text-chocolateBrownLight font-medium leading-4`}>
                            {n.message}
                          </Text>
                          {!n.read && (
                            <View style={tw`self-start mt-1.5 flex-row items-center gap-1`}>
                              <View style={tw`w-2 h-2 rounded-full bg-strawberryPink`} />
                              <Text style={tw`text-[10px] font-black text-strawberryPink`}>New</Text>
                            </View>
                          )}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ══ Order Details Modal ══ */}
      <OrderDetailsModal
        order={selectedOrderDetails}
        visible={orderDetailsVisible}
        onClose={() => setOrderDetailsVisible(false)}
        onUpdateStatus={handleUpdateStatus}
        onDelete={handleDeleteOrder}
        actionLoading={actionLoading}
      />

      {/* ══════════════════ DAILY MENU TAB ══════════════════ */}
      {adminTab === 'daily-menu' && (
        <ScrollView style={tw`flex-1 bg-vanillaCream`} showsVerticalScrollIndicator={false}>
          {/* Header */}
          <View style={tw`px-5 pt-4 pb-3 flex-row items-center justify-between`}>
            <View style={tw`flex-1 pr-3`}>
              <Text style={tw`text-xl font-black text-chocolateBrown`}>📅 Daily Menu</Text>
              <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                Curate daily flavours, special prices & stock limits
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => fetchDailyMenus({ silent: true })}
              disabled={dmRefreshing || dmLoading}
              style={tw`flex-row items-center gap-1.5 bg-white px-3.5 py-2 rounded-2xl border border-vanillaCreamDark shadow-xs`}
            >
              {dmRefreshing ? (
                <ActivityIndicator size="small" color={COLORS.strawberryPink} />
              ) : (
                <Ionicons name="refresh" size={14} color={COLORS.strawberryPink} />
              )}
              <Text style={tw`text-xs font-black text-chocolateBrown`}>
                {dmRefreshing ? 'Syncing' : 'Refresh'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Date Picker */}
          <View style={tw`px-5 mb-4`}>
            <View style={tw`flex-row items-center justify-between mb-2`}>
              <Text style={tw`text-xs font-black text-chocolateBrown tracking-wider`}>SELECT DATE</Text>
              <View style={tw`flex-row items-center gap-3`}>
                <View style={tw`flex-row items-center gap-1`}>
                  <View style={tw`w-2 h-2 rounded-full bg-pistachioGreen`} />
                  <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Live</Text>
                </View>
                <View style={tw`flex-row items-center gap-1`}>
                  <View style={tw`w-2 h-2 rounded-full bg-amber-400`} />
                  <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Draft</Text>
                </View>
              </View>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={tw`flex-row gap-2`}>
                {Array.from({ length: 8 }, (_, i) => {
                  const d = new Date();
                  d.setDate(d.getDate() + i);
                  const dateStr = formatLocalDate(d);
                  const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
                  const isSelected = dateStr === dmSelectedDate;
                  const menuForDate = dailyMenus.find((m) => m.date === dateStr);
                  return (
                    <TouchableOpacity
                      key={dateStr}
                      onPress={() => setDmSelectedDate(dateStr)}
                      style={[
                        tw`px-4 py-2.5 rounded-2xl border items-center min-w-[76px]`,
                        isSelected
                          ? tw`bg-strawberryPink border-strawberryPink shadow-sm`
                          : tw`bg-white border-vanillaCreamDark`,
                      ]}
                    >
                      <Text style={[tw`text-xs font-black`, isSelected ? tw`text-white` : tw`text-chocolateBrown`]}>{label}</Text>
                      <Text style={[tw`text-[10px] mt-0.5`, isSelected ? tw`text-white/85` : tw`text-chocolateBrownMuted`]}>{dateStr.slice(5)}</Text>
                      {menuForDate && (
                        <View
                          style={[
                            tw`w-2 h-2 rounded-full mt-1`,
                            isSelected
                              ? tw`bg-white`
                              : menuForDate.isPublished
                                ? tw`bg-pistachioGreen`
                                : tw`bg-amber-400`,
                          ]}
                        />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          {/* Loading */}
          {dmLoading && (
            <View style={tw`items-center py-8`}>
              <ActivityIndicator size="small" color={COLORS.strawberryPink} />
              <Text style={tw`text-xs text-chocolateBrownMuted mt-2`}>Loading menus…</Text>
            </View>
          )}

          {!dmLoading && (
            <>
              {/* Create / Status bar */}
              <View style={tw`mx-5 mb-4 p-4 bg-white rounded-3xl border border-vanillaCreamDark shadow-sm`}>
                <View style={tw`flex-row items-center justify-between mb-3`}>
                  <View style={tw`flex-1 pr-2`}>
                    <View style={tw`flex-row items-center gap-2`}>
                      <View
                        style={[
                          tw`px-2.5 py-1 rounded-full`,
                          currentDailyMenu
                            ? currentDailyMenu.isPublished
                              ? tw`bg-emerald-50 border border-emerald-200`
                              : tw`bg-amber-50 border border-amber-200`
                            : tw`bg-vanillaCream border border-vanillaCreamDark`,
                        ]}
                      >
                        <Text
                          style={[
                            tw`text-[11px] font-black`,
                            currentDailyMenu
                              ? currentDailyMenu.isPublished
                                ? tw`text-emerald-700`
                                : tw`text-amber-700`
                              : tw`text-chocolateBrownMuted`,
                          ]}
                        >
                          {currentDailyMenu
                            ? currentDailyMenu.isPublished
                              ? '● LIVE ON MENU'
                              : '● DRAFT MENU'
                            : 'NO MENU SCHEDULED'}
                        </Text>
                      </View>
                      {dmSaving && !dmPublishing && (
                        <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                      )}
                    </View>
                    <Text style={tw`text-xs text-chocolateBrownMuted mt-1 font-medium`}>{dmSelectedDate}</Text>
                  </View>
                  {currentDailyMenu && (
                    <View style={tw`flex-row items-center gap-2`}>
                      <Text style={tw`text-xs font-bold text-chocolateBrownMuted`}>
                        {currentDailyMenu.isPublished ? 'Published' : 'Draft'}
                      </Text>
                      <Switch
                        value={currentDailyMenu.isPublished}
                        onValueChange={(v) => publishAndRefreshDailyMenu(v)}
                        disabled={dmPublishing || dmSaving}
                        trackColor={{ false: '#D1C4B0', true: COLORS.pistachioGreen }}
                        thumbColor="#fff"
                      />
                    </View>
                  )}
                </View>

                {!currentDailyMenu && (
                  <View style={tw`gap-2`}>
                    <TouchableOpacity
                      onPress={() =>
                        saveDailyMenu({
                          date: dmSelectedDate,
                          title: `Menu for ${dmSelectedDate}`,
                          isPublished: false,
                          items: [],
                          availableFlavors: [],
                          notes: '',
                        })
                      }
                      style={tw`bg-strawberryPink py-3 rounded-2xl items-center flex-row justify-center gap-2`}
                      disabled={dmSaving}
                    >
                      {dmSaving ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <>
                          <Ionicons name="add-circle-outline" size={18} color="#fff" />
                          <Text style={tw`text-white font-black text-sm`}>Create Menu for {dmSelectedDate}</Text>
                        </>
                      )}
                    </TouchableOpacity>
                    {dailyMenus.length > 0 && (
                      <TouchableOpacity
                        onPress={() => {
                          const latest = [...dailyMenus].sort((a, b) => b.date.localeCompare(a.date))[0];
                          if (!latest) return;
                          saveDailyMenu({
                            date: dmSelectedDate,
                            title: `Menu for ${dmSelectedDate}`,
                            isPublished: false,
                            items: latest.items || [],
                            availableFlavors: latest.availableFlavors || [],
                            notes: latest.notes || '',
                          });
                        }}
                        style={tw`bg-vanillaCream border border-vanillaCreamDark py-2.5 rounded-2xl items-center flex-row justify-center gap-1.5`}
                        disabled={dmSaving}
                      >
                        <Ionicons name="copy-outline" size={15} color={COLORS.chocolateBrown} />
                        <Text style={tw`text-chocolateBrown font-bold text-xs`}>
                          Copy Flavours & Overrides from { [...dailyMenus].sort((a, b) => b.date.localeCompare(a.date))[0]?.date }
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}

                {currentDailyMenu && (
                  <>
                    {/* Title & Daily Note */}
                    <View style={tw`gap-2.5 mb-3 pt-2 border-t border-vanillaCreamDark`}>
                      <View>
                        <Text style={tw`text-[10px] font-black text-chocolateBrownMuted mb-1`}>MENU TITLE</Text>
                        <TextInput
                          value={dmTitleDraft}
                          onChangeText={setDmTitleDraft}
                          onEndEditing={() => {
                            const nextTitle = dmTitleDraft.trim() || `Menu for ${dmSelectedDate}`;
                            if (nextTitle !== currentDailyMenu.title) {
                              saveDailyMenu({ ...currentDailyMenu, title: nextTitle }, currentDailyMenu.id);
                            }
                          }}
                          placeholder={`Menu for ${dmSelectedDate}`}
                          placeholderTextColor="#B59F8E"
                          style={tw`bg-vanillaCream rounded-xl px-3 py-2 text-xs font-bold text-chocolateBrown border border-vanillaCreamDark`}
                        />
                      </View>
                      <View>
                        <Text style={tw`text-[10px] font-black text-chocolateBrownMuted mb-1`}>CUSTOMER HIGHLIGHT / NOTE</Text>
                        <TextInput
                          value={dmNotesDraft}
                          onChangeText={setDmNotesDraft}
                          onEndEditing={() => {
                            const nextNotes = dmNotesDraft.trim();
                            if (nextNotes !== (currentDailyMenu.notes || '')) {
                              saveDailyMenu({ ...currentDailyMenu, notes: nextNotes }, currentDailyMenu.id);
                            }
                          }}
                          placeholder="e.g. Fresh mango batch churned at 9 AM!"
                          placeholderTextColor="#B59F8E"
                          style={tw`bg-vanillaCream rounded-xl px-3 py-2 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                        />
                      </View>
                    </View>

                    <View style={tw`flex-row gap-2`}>
                      <TouchableOpacity
                        onPress={() => setDmPreviewVisible(true)}
                        style={tw`flex-1 border border-strawberryPink py-2.5 rounded-2xl items-center flex-row justify-center gap-1`}
                      >
                        <Ionicons name="eye-outline" size={15} color={COLORS.strawberryPink} />
                        <Text style={tw`text-strawberryPink font-black text-xs`}>Preview</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => publishAndRefreshDailyMenu(true)}
                        style={tw`flex-2 bg-pistachioGreen py-2.5 px-4 rounded-2xl items-center flex-row justify-center gap-1.5`}
                        disabled={dmPublishing || dmSaving}
                      >
                        {dmPublishing || dmRefreshing ? (
                          <ActivityIndicator size="small" color="#fff" />
                        ) : (
                          <Ionicons name={currentDailyMenu.isPublished ? 'sync' : 'rocket-outline'} size={15} color="#fff" />
                        )}
                        <Text style={tw`text-white font-black text-xs`}>
                          {dmPublishing
                            ? 'Publishing & Syncing…'
                            : currentDailyMenu.isPublished
                              ? 'Republish & Refresh'
                              : 'Publish Menu'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={deleteDailyMenu}
                        disabled={dmSaving || dmPublishing}
                        style={tw`bg-red-50 border border-red-200 px-3 py-2.5 rounded-2xl items-center justify-center`}
                      >
                        <Ionicons name="trash-outline" size={16} color="#DC2626" />
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </View>

              {/* Ice Cream Flavors */}
              {currentDailyMenu && (
                <View style={tw`mx-5 mb-4 p-4 bg-white rounded-3xl border border-vanillaCreamDark shadow-sm`}>
                  <View style={tw`flex-row items-center justify-between mb-1`}>
                    <View style={tw`flex-row items-center gap-2`}>
                      <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
                        <Text style={tw`text-base`}>🍦</Text>
                      </View>
                      <View>
                        <Text style={tw`text-sm font-black text-chocolateBrown`}>Available Flavours Today</Text>
                        <Text style={tw`text-[11px] text-chocolateBrownMuted`}>
                          Type any custom flavour or pick from presets below
                        </Text>
                      </View>
                    </View>
                    <View style={tw`bg-vanillaCream px-2.5 py-1 rounded-full border border-vanillaCreamDark`}>
                      <Text style={tw`text-[11px] font-black text-chocolateBrown`}>
                        {currentDailyMenu.availableFlavors.length} active
                      </Text>
                    </View>
                  </View>

                  {/* Custom Flavour Input Field */}
                  <View style={tw`flex-row items-center gap-2 mt-3 mb-3`}>
                    <View style={tw`flex-1 flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3 py-2`}>
                      <Ionicons name="ice-cream-outline" size={16} color={COLORS.strawberryPink} style={tw`mr-2`} />
                      <TextInput
                        value={dmCustomFlavor}
                        onChangeText={setDmCustomFlavor}
                        onSubmitEditing={handleAddCustomFlavor}
                        returnKeyType="done"
                        placeholder="Add custom flavour (e.g. Matcha Cream)"
                        placeholderTextColor="#B59F8E"
                        style={tw`flex-1 text-xs font-bold text-chocolateBrown py-0.5`}
                      />
                      {dmCustomFlavor.length > 0 && (
                        <TouchableOpacity onPress={() => setDmCustomFlavor('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Ionicons name="close-circle" size={16} color="#B59F8E" />
                        </TouchableOpacity>
                      )}
                    </View>
                    <TouchableOpacity
                      onPress={handleAddCustomFlavor}
                      disabled={!dmCustomFlavor.trim() || dmSaving}
                      style={[
                        tw`px-4 py-2.5 rounded-2xl flex-row items-center gap-1 shadow-xs`,
                        dmCustomFlavor.trim() ? tw`bg-strawberryPink` : tw`bg-vanillaCreamDark`,
                      ]}
                    >
                      <Ionicons name="add" size={16} color="#fff" />
                      <Text style={tw`text-white text-xs font-black`}>Add</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Active / Selected Flavours Today (supports removing custom + preset flavours) */}
                  {currentDailyMenu.availableFlavors.length > 0 && (
                    <View style={tw`mb-3 p-3 rounded-2xl bg-vanillaCream/60 border border-vanillaCreamDark`}>
                      <View style={tw`flex-row items-center justify-between mb-2`}>
                        <Text style={tw`text-[10px] font-black text-chocolateBrown tracking-wider`}>
                          TODAY'S SELECTED FLAVOURS ({currentDailyMenu.availableFlavors.length})
                        </Text>
                        <TouchableOpacity
                          onPress={() => saveDailyMenu({ ...currentDailyMenu, availableFlavors: [] }, currentDailyMenu.id)}
                          disabled={dmSaving}
                        >
                          <Text style={tw`text-[11px] font-bold text-strawberryPink`}>Clear all</Text>
                        </TouchableOpacity>
                      </View>
                      <View style={tw`flex-row flex-wrap gap-2`}>
                        {currentDailyMenu.availableFlavors.map((flavor) => {
                          const isCustom = !ICE_CREAM_FLAVORS.some((p) => p.toLowerCase() === flavor.toLowerCase());
                          return (
                            <TouchableOpacity
                              key={flavor}
                              onPress={() => {
                                const updated = currentDailyMenu.availableFlavors.filter((f) => f !== flavor);
                                saveDailyMenu({ ...currentDailyMenu, availableFlavors: updated }, currentDailyMenu.id);
                              }}
                              style={[
                                tw`px-3 py-1.5 rounded-full flex-row items-center gap-1.5 border`,
                                isCustom
                                  ? tw`bg-strawberryPink border-strawberryPink`
                                  : tw`bg-chocolateBrown border-chocolateBrown`,
                              ]}
                            >
                              {isCustom && <Ionicons name="sparkles" size={11} color="#fff" />}
                              <Text style={tw`text-xs font-bold text-white`}>{flavor}</Text>
                              <Ionicons name="close" size={13} color="rgba(255,255,255,0.85)" />
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {/* Preset Quick Pick */}
                  <Text style={tw`text-[10px] font-black text-chocolateBrownMuted tracking-wider mb-2`}>
                    QUICK PRESET FLAVOURS
                  </Text>
                  <View style={tw`flex-row flex-wrap gap-2`}>
                    {ICE_CREAM_FLAVORS.map((flavor) => {
                      const selected = currentDailyMenu.availableFlavors.some(
                        (f) => f.toLowerCase() === flavor.toLowerCase()
                      );
                      return (
                        <TouchableOpacity
                          key={flavor}
                          onPress={() => {
                            const updated = selected
                              ? currentDailyMenu.availableFlavors.filter((f) => f.toLowerCase() !== flavor.toLowerCase())
                              : [...currentDailyMenu.availableFlavors, flavor];
                            saveDailyMenu({ ...currentDailyMenu, availableFlavors: updated }, currentDailyMenu.id);
                          }}
                          style={[
                            tw`px-3 py-1.5 rounded-full border flex-row items-center gap-1`,
                            selected ? tw`bg-emerald-50 border-pistachioGreen` : tw`bg-white border-vanillaCreamDark`,
                          ]}
                        >
                          {selected && <Ionicons name="checkmark" size={12} color={COLORS.pistachioGreen} />}
                          <Text style={[tw`text-xs font-bold`, selected ? tw`text-chocolateBrown` : tw`text-chocolateBrownMuted`]}>
                            {flavor}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Products availability */}
              {currentDailyMenu && (
                <View style={tw`mx-5 mb-6`}>
                  <View style={tw`flex-row items-center justify-between mb-2.5`}>
                    <Text style={tw`text-sm font-black text-chocolateBrown`}>📋 Products for {dmSelectedDate}</Text>
                    {currentDailyMenu.items.length > 0 && (
                      <TouchableOpacity
                        onPress={() => saveDailyMenu({ ...currentDailyMenu, items: [] }, currentDailyMenu.id)}
                        disabled={dmSaving}
                      >
                        <Text style={tw`text-xs font-bold text-strawberryPink`}>Reset overrides</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  <View style={tw`flex-row items-center bg-white rounded-2xl border border-vanillaCreamDark px-3 py-2 mb-3`}>
                    <Ionicons name="search" size={15} color="#B59F8E" style={tw`mr-2`} />
                    <TextInput
                      value={dmProductSearch}
                      onChangeText={setDmProductSearch}
                      placeholder="Filter products for daily overrides…"
                      placeholderTextColor="#B59F8E"
                      style={tw`flex-1 text-xs text-chocolateBrown py-0.5`}
                    />
                    {dmProductSearch.length > 0 && (
                      <TouchableOpacity onPress={() => setDmProductSearch('')}>
                        <Ionicons name="close-circle" size={16} color="#B59F8E" />
                      </TouchableOpacity>
                    )}
                  </View>

                  {menuItems
                    .filter((p) => !p.isArchived)
                    .filter((p) => !dmProductSearch.trim() || p.name.toLowerCase().includes(dmProductSearch.trim().toLowerCase()))
                    .map((product) => {
                      const override = currentDailyMenu.items.find((it) => it.menuItemId === product.id);
                      const isAvail = override ? override.isAvailable : true;
                      const dailyPrice = override?.dailyPrice;
                      const qty = override?.availableQuantity;
                      return (
                        <View key={`${dmSelectedDate}-${product.id}`} style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-4 mb-3 shadow-sm`}>
                          <View style={tw`flex-row items-center justify-between mb-2`}>
                            <View style={tw`flex-row items-center gap-2.5 flex-1`}>
                              {product.imageUrl ? (
                                <Image source={{ uri: product.imageUrl }} style={tw`w-10 h-10 rounded-xl`} resizeMode="cover" />
                              ) : (
                                <View style={tw`w-10 h-10 rounded-xl bg-vanillaCream items-center justify-center`}>
                                  <Text style={tw`text-lg`}>{categoryEmoji(product.category)}</Text>
                                </View>
                              )}
                              <View style={tw`flex-1`}>
                                <Text style={tw`text-sm font-black text-chocolateBrown`} numberOfLines={1}>{product.name}</Text>
                                <View style={tw`flex-row items-center gap-2 mt-0.5`}>
                                  <Text style={tw`text-xs text-chocolateBrownMuted`}>{product.price.toLocaleString()} XAF</Text>
                                  {dailyPrice !== undefined && (
                                    <View style={tw`bg-strawberryPinkLight px-2 py-0.5 rounded-full`}>
                                      <Text style={tw`text-[10px] font-black text-strawberryPink`}>
                                        Today: {dailyPrice.toLocaleString()} XAF
                                      </Text>
                                    </View>
                                  )}
                                  {qty !== undefined && (
                                    <View style={tw`bg-vanillaCream px-2 py-0.5 rounded-full border border-vanillaCreamDark`}>
                                      <Text style={tw`text-[10px] font-bold text-chocolateBrown`}>
                                        {qty} left
                                      </Text>
                                    </View>
                                  )}
                                </View>
                              </View>
                            </View>
                            <Switch
                              value={isAvail}
                              onValueChange={(v) => updateDailyProductOverride(product.id, { isAvailable: v })}
                              trackColor={{ false: '#D1C4B0', true: COLORS.pistachioGreen }}
                            />
                          </View>
                          {isAvail && (
                            <View style={tw`flex-row gap-2`}>
                              <View style={tw`flex-1`}>
                                <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold mb-1`}>DAILY PRICE (XAF)</Text>
                                <TextInput
                                  key={`${dmSelectedDate}-${product.id}-price`}
                                  style={tw`bg-vanillaCream rounded-xl px-3 py-2 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                                  placeholder={`${product.price}`}
                                  placeholderTextColor="#B59F8E"
                                  keyboardType="numeric"
                                  defaultValue={dailyPrice !== undefined ? String(dailyPrice) : ''}
                                  onEndEditing={(e) => {
                                    const raw = e.nativeEvent.text.trim();
                                    const val = raw ? parseFloat(raw) : NaN;
                                    const safePrice = !isNaN(val) && val >= 0 ? val : undefined;
                                    if (safePrice !== dailyPrice) {
                                      updateDailyProductOverride(product.id, { dailyPrice: safePrice });
                                    }
                                  }}
                                />
                              </View>
                              <View style={tw`flex-1`}>
                                <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold mb-1`}>QUANTITY</Text>
                                <TextInput
                                  key={`${dmSelectedDate}-${product.id}-qty`}
                                  style={tw`bg-vanillaCream rounded-xl px-3 py-2 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                                  placeholder="Unlimited"
                                  placeholderTextColor="#B59F8E"
                                  keyboardType="numeric"
                                  defaultValue={qty !== undefined ? String(qty) : ''}
                                  onEndEditing={(e) => {
                                    const raw = e.nativeEvent.text.trim();
                                    const val = raw ? parseInt(raw, 10) : NaN;
                                    const safeQty = !isNaN(val) && val >= 0 ? val : undefined;
                                    if (safeQty !== qty) {
                                      updateDailyProductOverride(product.id, { availableQuantity: safeQty });
                                    }
                                  }}
                                />
                              </View>
                            </View>
                          )}
                          {!isAvail && (
                            <View style={tw`bg-red-50 rounded-xl px-3 py-1.5 mt-1`}>
                              <Text style={tw`text-xs text-red-500 font-bold`}>Hidden from customers today</Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                </View>
              )}
            </>
          )}

          {/* Preview Modal */}
          <Modal visible={dmPreviewVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setDmPreviewVisible(false)}>
            <View style={tw`flex-1 bg-vanillaCream`}>
              <View style={tw`flex-row items-center justify-between px-5 pt-6 pb-4 border-b border-vanillaCreamDark bg-white`}>
                <View>
                  <Text style={tw`text-lg font-black text-chocolateBrown`}>👁 Customer Preview</Text>
                  <Text style={tw`text-xs text-chocolateBrownMuted`}>
                    {currentDailyMenu?.title || `Menu for ${dmSelectedDate}`}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setDmPreviewVisible(false)}>
                  <Ionicons name="close" size={24} color={COLORS.chocolateBrown} />
                </TouchableOpacity>
              </View>
              <ScrollView style={tw`flex-1 p-5`}>
                {currentDailyMenu?.notes ? (
                  <View style={tw`bg-strawberryPinkLight border border-strawberryPink/30 rounded-2xl p-3 mb-4 flex-row items-center gap-2`}>
                    <Ionicons name="sparkles" size={16} color={COLORS.strawberryPink} />
                    <Text style={tw`text-xs font-bold text-chocolateBrown flex-1`}>{currentDailyMenu.notes}</Text>
                  </View>
                ) : null}
                {currentDailyMenu && currentDailyMenu.availableFlavors.length > 0 && (
                  <View style={tw`mb-4`}>
                    <Text style={tw`text-sm font-black text-chocolateBrown mb-2`}>Today's Flavours 🍦</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View style={tw`flex-row gap-2`}>
                        {currentDailyMenu.availableFlavors.map((f) => (
                          <View key={f} style={tw`bg-chocolateBrown px-3 py-1.5 rounded-full`}>
                            <Text style={tw`text-white text-xs font-bold`}>{f}</Text>
                          </View>
                        ))}
                      </View>
                    </ScrollView>
                  </View>
                )}
                <Text style={tw`text-sm font-black text-chocolateBrown mb-3`}>Available Products</Text>
                <View style={tw`flex-row flex-wrap justify-between gap-y-3`}>
                  {menuItems.filter((p) => !p.isArchived && p.isActive !== false).map((product) => {
                    const override = currentDailyMenu?.items.find((it) => it.menuItemId === product.id);
                    if (override && !override.isAvailable) return null;
                    const price = override?.dailyPrice ?? product.price;
                    const qtyLeft = override?.availableQuantity;
                    return (
                      <View key={product.id} style={[tw`bg-white rounded-3xl border border-vanillaCreamDark shadow-sm overflow-hidden`, { width: '48%' }]}>
                        {product.imageUrl ? (
                          <Image source={{ uri: product.imageUrl }} style={{ width: '100%', height: 100 }} resizeMode="cover" />
                        ) : (
                          <View style={[{ width: '100%', height: 100 }, tw`bg-vanillaCream items-center justify-center`]}>
                            <Text style={tw`text-4xl`}>{categoryEmoji(product.category)}</Text>
                          </View>
                        )}
                        <View style={tw`p-3`}>
                          <Text style={tw`text-xs font-black text-chocolateBrown`} numberOfLines={1}>{product.name}</Text>
                          <View style={tw`flex-row items-center gap-1.5 mt-0.5`}>
                            <Text style={tw`text-xs text-strawberryPink font-bold`}>{price.toLocaleString()} XAF</Text>
                            {override?.dailyPrice !== undefined && override.dailyPrice < product.price && (
                              <Text style={tw`text-[10px] text-chocolateBrownMuted line-through`}>{product.price.toLocaleString()}</Text>
                            )}
                          </View>
                          {qtyLeft !== undefined && (
                            <Text style={tw`text-[10px] font-bold text-pistachioGreen mt-0.5`}>
                              {qtyLeft === 0 ? 'Sold out today' : `${qtyLeft} available`}
                            </Text>
                          )}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          </Modal>
        </ScrollView>
      )}

      {/* ══════════════════ PAYMENTS TAB ══════════════════ */}
      {adminTab === 'payments' && (
        <View style={tw`flex-1 bg-vanillaCream`}>
          {/* Header */}
          <View style={tw`px-5 pt-4 pb-3 bg-white border-b border-vanillaCreamDark`}>
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <View>
                <Text style={tw`text-xl font-black text-chocolateBrown`}>💳 Payments</Text>
                <Text style={tw`text-xs text-chocolateBrownMuted`}>{filteredPayments.length} transaction{filteredPayments.length !== 1 ? 's' : ''}</Text>
              </View>
              <TouchableOpacity onPress={fetchPayments} style={tw`p-2`} disabled={paymentsLoading}>
                {paymentsLoading ? <ActivityIndicator size="small" color={COLORS.strawberryPink} /> : <Ionicons name="refresh-outline" size={20} color={COLORS.strawberryPink} />}
              </TouchableOpacity>
            </View>

            {/* Summary chips */}
            <View style={tw`flex-row gap-2 mb-3`}>
              {(() => {
                const today = new Date().toISOString().slice(0, 10);
                const todayTotal = payments.filter((p) => p.createdAt.startsWith(today) && p.status === 'paid').reduce((s, p) => s + p.amount, 0);
                const paidTotal = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);
                return (
                  <>
                    <View style={tw`flex-1 bg-pistachioGreen/10 border border-pistachioGreen/30 rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>TODAY</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{todayTotal.toLocaleString()}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>XAF</Text>
                    </View>
                    <View style={tw`flex-1 bg-blue-50 border border-blue-200 rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>TOTAL PAID</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{paidTotal.toLocaleString()}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>XAF</Text>
                    </View>
                    <View style={tw`flex-1 bg-amber-50 border border-amber-200 rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>PENDING</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{payments.filter((p) => p.status === 'pending').length}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>orders</Text>
                    </View>
                  </>
                );
              })()}
            </View>

            {/* Search */}
            <View style={tw`flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3 mb-3`}>
              <Ionicons name="search-outline" size={16} color={COLORS.chocolateBrownMuted} />
              <TextInput
                style={tw`flex-1 py-2.5 px-2 text-xs text-chocolateBrown`}
                placeholder="Search by name, ref or order ID…"
                placeholderTextColor={COLORS.chocolateBrownMuted}
                value={paymentSearch}
                onChangeText={setPaymentSearch}
              />
              {paymentSearch.length > 0 && (
                <TouchableOpacity onPress={() => setPaymentSearch('')}>
                  <Ionicons name="close-circle" size={16} color={COLORS.chocolateBrownMuted} />
                </TouchableOpacity>
              )}
            </View>

            {/* Method filter */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={tw`flex-row gap-2 mb-2`}>
                {(['all', 'mtn-momo', 'orange-money'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    onPress={() => setPaymentMethodFilter(m)}
                    style={[tw`px-3 py-1.5 rounded-full border`, paymentMethodFilter === m ? tw`bg-chocolateBrown border-chocolateBrown` : tw`bg-white border-vanillaCreamDark`]}
                  >
                    <Text style={[tw`text-xs font-bold`, paymentMethodFilter === m ? tw`text-white` : tw`text-chocolateBrownMuted`]}>
                      {m === 'all' ? 'All Methods' : m === 'mtn-momo' ? '📱 MTN MoMo' : '🟠 Orange Money'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>

            {/* Status filter */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={tw`flex-row gap-2`}>
                {(['all', 'paid', 'pending', 'failed'] as const).map((s) => {
                  const colors = s === 'paid' ? tw`bg-pistachioGreen border-pistachioGreen` : s === 'pending' ? tw`bg-amber-400 border-amber-400` : s === 'failed' ? tw`bg-red-400 border-red-400` : tw`bg-chocolateBrown border-chocolateBrown`;
                  return (
                    <TouchableOpacity
                      key={s}
                      onPress={() => setPaymentStatusFilter(s)}
                      style={[tw`px-3 py-1.5 rounded-full border`, paymentStatusFilter === s ? colors : tw`bg-white border-vanillaCreamDark`]}
                    >
                      <Text style={[tw`text-xs font-bold`, paymentStatusFilter === s ? tw`text-white` : tw`text-chocolateBrownMuted`]}>
                        {s === 'all' ? 'All Status' : s.charAt(0).toUpperCase() + s.slice(1)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </View>

          {/* Transaction list */}
          {paymentsLoading ? (
            <View style={tw`flex-1 items-center justify-center`}>
              <ActivityIndicator size="large" color={COLORS.strawberryPink} />
              <Text style={tw`text-xs text-chocolateBrownMuted mt-3`}>Loading transactions…</Text>
            </View>
          ) : filteredPayments.length === 0 ? (
            <View style={tw`flex-1 items-center justify-center px-8`}>
              <Text style={tw`text-4xl mb-3`}>💳</Text>
              <Text style={tw`text-base font-black text-chocolateBrown text-center`}>No transactions found</Text>
              <Text style={tw`text-xs text-chocolateBrownMuted text-center mt-1`}>Adjust filters or refresh</Text>
            </View>
          ) : (
            <FlatList
              data={filteredPayments}
              keyExtractor={(item) => item.id}
              contentContainerStyle={tw`p-4 pb-8`}
              showsVerticalScrollIndicator={false}
              renderItem={({ item }) => {
                const statusStyle =
                  item.status === 'paid'
                    ? { bg: tw`bg-pistachioGreen/10 border-pistachioGreen/30`, text: tw`text-green-700`, badge: tw`bg-pistachioGreen` }
                    : item.status === 'pending'
                    ? { bg: tw`bg-amber-50 border-amber-200`, text: tw`text-amber-700`, badge: tw`bg-amber-400` }
                    : { bg: tw`bg-red-50 border-red-200`, text: tw`text-red-700`, badge: tw`bg-red-500` };
                return (
                  <TouchableOpacity
                    onPress={() => { setSelectedPayment(item); setPaymentDetailVisible(true); }}
                    style={[tw`bg-white rounded-3xl border p-4 mb-3 shadow-sm`, statusStyle.bg]}
                    activeOpacity={0.75}
                  >
                    {/* Top row */}
                    <View style={tw`flex-row items-start justify-between mb-2`}>
                      <View style={tw`flex-1`}>
                        <View style={tw`flex-row items-center gap-2 mb-1`}>
                          <View style={[tw`px-2 py-0.5 rounded-lg`, statusStyle.badge]}>
                            <Text style={tw`text-white text-[10px] font-black`}>{item.status.toUpperCase()}</Text>
                          </View>
                          <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>{item.transactionRef}</Text>
                        </View>
                        <Text style={tw`text-sm font-black text-chocolateBrown`}>{item.customerName}</Text>
                        <Text style={tw`text-xs text-chocolateBrownMuted`}>{item.phoneNumber} · Order #{item.orderId}</Text>
                      </View>
                      <View style={tw`items-end`}>
                        <Text style={[tw`text-base font-black`, statusStyle.text]}>{item.amount.toLocaleString()}</Text>
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>XAF</Text>
                      </View>
                    </View>
                    {/* Bottom row */}
                    <View style={tw`flex-row items-center justify-between border-t border-vanillaCreamDark pt-2`}>
                      <Text style={tw`text-xs font-bold text-chocolateBrownMuted`}>
                        {item.paymentMethod === 'mtn-momo' ? '📱 MTN MoMo' : '🟠 Orange Money'}
                      </Text>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted`}>{formatDate(item.createdAt)} · {formatTime(item.createdAt)}</Text>
                      <Ionicons name="chevron-forward-outline" size={14} color={COLORS.chocolateBrownMuted} />
                    </View>
                  </TouchableOpacity>
                );
              }}
            />
          )}

          {/* Payment Detail Modal */}
          <Modal visible={paymentDetailVisible} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setPaymentDetailVisible(false)}>
            {selectedPayment && (
              <View style={tw`flex-1 bg-vanillaCream`}>
                <View style={tw`flex-row items-center justify-between px-5 pt-6 pb-4 border-b border-vanillaCreamDark bg-white`}>
                  <Text style={tw`text-lg font-black text-chocolateBrown`}>Transaction Details</Text>
                  <TouchableOpacity onPress={() => setPaymentDetailVisible(false)}>
                    <Ionicons name="close" size={24} color={COLORS.chocolateBrown} />
                  </TouchableOpacity>
                </View>
                <ScrollView style={tw`flex-1 p-5`}>
                  {/* Status badge */}
                  <View style={tw`items-center mb-6`}>
                    <View style={[
                      tw`w-16 h-16 rounded-full items-center justify-center mb-3`,
                      selectedPayment.status === 'paid' ? tw`bg-pistachioGreen` : selectedPayment.status === 'pending' ? tw`bg-amber-400` : tw`bg-red-500`
                    ]}>
                      <Ionicons
                        name={selectedPayment.status === 'paid' ? 'checkmark-done' : selectedPayment.status === 'pending' ? 'time' : 'close'}
                        size={32} color="#fff"
                      />
                    </View>
                    <Text style={tw`text-2xl font-black text-chocolateBrown`}>{selectedPayment.amount.toLocaleString()} XAF</Text>
                    <Text style={tw`text-sm text-chocolateBrownMuted mt-1`}>{selectedPayment.status.toUpperCase()}</Text>
                  </View>

                  {/* Detail rows */}
                  {[
                    { label: 'Transaction Ref', value: selectedPayment.transactionRef },
                    { label: 'Provider Ref', value: selectedPayment.providerRef || 'N/A' },
                    { label: 'Order ID', value: selectedPayment.orderId },
                    { label: 'Customer', value: selectedPayment.customerName },
                    { label: 'Phone', value: selectedPayment.phoneNumber },
                    { label: 'Method', value: selectedPayment.paymentMethod === 'mtn-momo' ? '📱 MTN MoMo' : '🟠 Orange Money' },
                    { label: 'Date', value: `${formatDate(selectedPayment.createdAt)} at ${formatTime(selectedPayment.createdAt)}` },
                    { label: 'Fee', value: selectedPayment.fee ? `${selectedPayment.fee.toLocaleString()} XAF` : 'N/A' },
                  ].map((row) => (
                    <View key={row.label} style={tw`flex-row items-center justify-between py-3 border-b border-vanillaCreamDark`}>
                      <Text style={tw`text-xs text-chocolateBrownMuted font-bold`}>{row.label}</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown text-right flex-1 ml-4`}>{row.value}</Text>
                    </View>
                  ))}

                  {/* View Order button */}
                  <TouchableOpacity
                    onPress={() => {
                      setPaymentDetailVisible(false);
                      const relatedOrder = orders.find((o) => o.id === selectedPayment.orderId);
                      if (relatedOrder) {
                        setSelectedOrderDetails(relatedOrder);
                        setOrderDetailsVisible(true);
                        setAdminTab('orders');
                      } else {
                        Alert.alert('Order', `Order ${selectedPayment.orderId} could not be found in current session.`);
                      }
                    }}
                    style={tw`mt-6 bg-strawberryPink py-4 rounded-3xl items-center`}
                  >
                    <Text style={tw`text-white font-black`}>View Related Order →</Text>
                  </TouchableOpacity>
                </ScrollView>
              </View>
            )}
          </Modal>
        </View>
      )}
      {/* ══════════════════ CUSTOMERS TAB ══════════════════ */}
      {adminTab === 'customers' && (
        <View style={tw`flex-1 bg-vanillaCream`}>
          {/* Header */}
          <View style={tw`px-5 pt-4 pb-3 bg-white border-b border-vanillaCreamDark`}>
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <View>
                <Text style={tw`text-xl font-black text-chocolateBrown`}>👥 Registered Customers</Text>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  {filteredCustomers.length} registered customer{filteredCustomers.length !== 1 ? 's' : ''}
                </Text>
              </View>
              <TouchableOpacity onPress={fetchCustomers} style={tw`p-2`} disabled={customersLoading}>
                {customersLoading ? (
                  <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                ) : (
                  <Ionicons name="refresh-outline" size={20} color={COLORS.strawberryPink} />
                )}
              </TouchableOpacity>
            </View>

            {/* KPI Cards */}
            <View style={tw`flex-row gap-2 mb-3`}>
              {(() => {
                const totalCust = customers.length;
                const activeCust = customers.filter((c) => (c.ordersCount || 0) > 0).length;
                const totalSpent = customers.reduce((sum, c) => sum + (c.totalSpent || 0), 0);
                return (
                  <>
                    <View style={tw`flex-1 bg-strawberryPink/10 border border-strawberryPink/20 rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>CUSTOMERS</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{totalCust}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>registered</Text>
                    </View>
                    <View style={tw`flex-1 bg-pistachioGreen/10 border border-pistachioGreen/30 rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>ORDERED</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{activeCust}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>active buyers</Text>
                    </View>
                    <View style={tw`flex-1 bg-butterYellowLight border border-butterYellow rounded-2xl p-2.5 items-center`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>LIFETIME</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{totalSpent.toLocaleString()}</Text>
                      <Text style={tw`text-[9px] text-chocolateBrownMuted`}>XAF</Text>
                    </View>
                  </>
                );
              })()}
            </View>

            {/* Search Input */}
            <View style={tw`flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3`}>
              <Ionicons name="search-outline" size={16} color={COLORS.chocolateBrownMuted} />
              <TextInput
                style={tw`flex-1 py-2.5 px-2 text-xs text-chocolateBrown`}
                placeholder="Search by name, email, or phone…"
                placeholderTextColor={COLORS.chocolateBrownMuted}
                value={customerSearch}
                onChangeText={setCustomerSearch}
              />
              {customerSearch.length > 0 && (
                <TouchableOpacity onPress={() => setCustomerSearch('')}>
                  <Ionicons name="close-circle" size={16} color={COLORS.chocolateBrownMuted} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Customer List */}
          {customersLoading ? (
            <View style={tw`flex-1 items-center justify-center`}>
              <ActivityIndicator size="large" color={COLORS.strawberryPink} />
              <Text style={tw`text-xs text-chocolateBrownMuted mt-3`}>Loading customers…</Text>
            </View>
          ) : filteredCustomers.length === 0 ? (
            <View style={tw`flex-1 items-center justify-center px-8`}>
              <Text style={tw`text-4xl mb-3`}>👥</Text>
              <Text style={tw`text-base font-black text-chocolateBrown text-center`}>No customers found</Text>
              <Text style={tw`text-xs text-chocolateBrownMuted text-center mt-1`}>Try adjusting your search query</Text>
            </View>
          ) : (
            <FlatList
              data={filteredCustomers}
              keyExtractor={(item) => item.id}
              contentContainerStyle={tw`p-4 pb-8`}
              showsVerticalScrollIndicator={false}
              renderItem={({ item, index }) => {
                const initials = item.name
                  ? item.name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase()
                  : 'CU';
                const avatarColors = ['bg-strawberryPink', 'bg-pistachioGreen', 'bg-blue-500', 'bg-amber-500', 'bg-purple-500', 'bg-rose-500'];
                const avatarColor = avatarColors[index % avatarColors.length];

                return (
                  <TouchableOpacity
                    onPress={() => {
                      setSelectedCustomer(item);
                      setCustomerDetailVisible(true);
                    }}
                    style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-4 mb-3 shadow-sm`}
                    activeOpacity={0.75}
                  >
                    {/* Top Row: Avatar + Name + Orders count */}
                    <View style={tw`flex-row items-center gap-3 mb-2.5`}>
                      <View style={[tw`w-12 h-12 rounded-2xl items-center justify-center`, tw`${avatarColor}`]}>
                        <Text style={tw`text-white font-black text-sm tracking-wider`}>{initials}</Text>
                      </View>
                      <View style={tw`flex-1`}>
                        <View style={tw`flex-row items-center justify-between`}>
                          <Text style={tw`text-sm font-black text-chocolateBrown`} numberOfLines={1}>
                            {item.name}
                          </Text>
                          {(item.ordersCount || 0) > 0 && (
                            <View style={tw`bg-pistachioGreenLight px-2 py-0.5 rounded-lg border border-pistachioGreen`}>
                              <Text style={tw`text-[10px] font-black text-green-800`}>
                                {item.ordersCount} {item.ordersCount === 1 ? 'order' : 'orders'}
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                          Customer ID: {item.id}
                        </Text>
                      </View>
                    </View>

                    {/* Email Row */}
                    <View style={tw`flex-row items-center gap-2 mb-1.5`}>
                      <Ionicons name="mail-outline" size={14} color={COLORS.chocolateBrownMuted} />
                      <Text style={tw`text-xs text-chocolateBrown font-medium flex-1`} numberOfLines={1}>
                        {item.email}
                      </Text>
                    </View>

                    {/* Phone Number Row + Quick Call */}
                    <View style={tw`flex-row items-center justify-between`}>
                      <View style={tw`flex-row items-center gap-2 flex-1`}>
                        <Ionicons name="call-outline" size={14} color={COLORS.pistachioGreen} />
                        <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                          {item.phone || 'No phone provided'}
                        </Text>
                      </View>
                      {item.phone && (
                        <TouchableOpacity
                          onPress={() => Linking.openURL(`tel:${item.phone?.replace(/[^0-9+]/g, '')}`)}
                          style={tw`bg-pistachioGreen/10 border border-pistachioGreen/30 px-2.5 py-1 rounded-xl flex-row items-center gap-1`}
                        >
                          <Ionicons name="call" size={11} color={COLORS.pistachioGreen} />
                          <Text style={tw`text-[10px] font-black text-green-800`}>Call</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {/* Total spent and last order date footer */}
                    {((item.totalSpent || 0) > 0 || item.lastOrderDate) && (
                      <View style={tw`flex-row items-center justify-between border-t border-vanillaCreamDark/60 pt-2 mt-2.5`}>
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                          {item.lastOrderDate ? `Last order: ${formatDate(item.lastOrderDate)}` : 'No recent orders'}
                        </Text>
                        {(item.totalSpent || 0) > 0 && (
                          <Text style={tw`text-xs font-black text-strawberryPink`}>
                            {(item.totalSpent || 0).toLocaleString()} XAF
                          </Text>
                        )}
                      </View>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
          )}

          {/* Customer Detail Modal */}
          <Modal
            visible={customerDetailVisible}
            animationType="slide"
            presentationStyle="pageSheet"
            onRequestClose={() => setCustomerDetailVisible(false)}
          >
            {selectedCustomer && (
              <View style={tw`flex-1 bg-vanillaCream`}>
                <View style={tw`flex-row items-center justify-between px-5 pt-6 pb-4 border-b border-vanillaCreamDark bg-white`}>
                  <Text style={tw`text-lg font-black text-chocolateBrown`}>Customer Profile</Text>
                  <TouchableOpacity onPress={() => setCustomerDetailVisible(false)}>
                    <Ionicons name="close" size={24} color={COLORS.chocolateBrown} />
                  </TouchableOpacity>
                </View>

                <ScrollView style={tw`flex-1 p-5`}>
                  {/* Top Avatar & Name */}
                  <View style={tw`items-center mb-6 bg-white p-5 rounded-3xl border border-vanillaCreamDark shadow-sm`}>
                    <View style={tw`w-20 h-20 rounded-3xl bg-strawberryPink items-center justify-center mb-3 shadow-md`}>
                      <Text style={tw`text-white font-black text-2xl`}>
                        {selectedCustomer.name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                    <Text style={tw`text-xl font-black text-chocolateBrown`}>{selectedCustomer.name}</Text>
                    <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>{selectedCustomer.email}</Text>
                    <View style={tw`flex-row items-center gap-1 mt-2 bg-vanillaCream px-3 py-1 rounded-full border border-vanillaCreamDark`}>
                      <Ionicons name="call-outline" size={12} color={COLORS.pistachioGreen} />
                      <Text style={tw`text-xs font-bold text-chocolateBrown`}>{selectedCustomer.phone || 'No phone'}</Text>
                    </View>

                    {/* Action buttons (Call / WhatsApp / Email) */}
                    <View style={tw`flex-row gap-2 mt-4 w-full`}>
                      {selectedCustomer.phone && (
                        <>
                          <TouchableOpacity
                            onPress={() => Linking.openURL(`tel:${selectedCustomer.phone?.replace(/[^0-9+]/g, '')}`)}
                            style={tw`flex-1 bg-pistachioGreen py-2.5 rounded-2xl items-center flex-row justify-center gap-1.5`}
                          >
                            <Ionicons name="call" size={14} color="#fff" />
                            <Text style={tw`text-white text-xs font-black`}>Call</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => Linking.openURL(`https://wa.me/${selectedCustomer.phone?.replace(/[^0-9]/g, '')}`)}
                            style={tw`flex-1 bg-emerald-600 py-2.5 rounded-2xl items-center flex-row justify-center gap-1.5`}
                          >
                            <Ionicons name="logo-whatsapp" size={14} color="#fff" />
                            <Text style={tw`text-white text-xs font-black`}>WhatsApp</Text>
                          </TouchableOpacity>
                        </>
                      )}
                      <TouchableOpacity
                        onPress={() => Linking.openURL(`mailto:${selectedCustomer.email}`)}
                        style={tw`flex-1 bg-chocolateBrown py-2.5 rounded-2xl items-center flex-row justify-center gap-1.5`}
                      >
                        <Ionicons name="mail" size={14} color="#fff" />
                        <Text style={tw`text-white text-xs font-black`}>Email</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Summary Stats */}
                  <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-4 mb-4 shadow-sm`}>
                    <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-3`}>
                      Purchase Activity
                    </Text>
                    <View style={tw`flex-row gap-3`}>
                      <View style={tw`flex-1 bg-vanillaCream p-3 rounded-2xl items-center border border-vanillaCreamDark`}>
                        <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>TOTAL ORDERS</Text>
                        <Text style={tw`text-lg font-black text-chocolateBrown mt-0.5`}>
                          {selectedCustomer.ordersCount || 0}
                        </Text>
                      </View>
                      <View style={tw`flex-1 bg-vanillaCream p-3 rounded-2xl items-center border border-vanillaCreamDark`}>
                        <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>LIFETIME SPENT</Text>
                        <Text style={tw`text-lg font-black text-strawberryPink mt-0.5`}>
                          {(selectedCustomer.totalSpent || 0).toLocaleString()}
                        </Text>
                        <Text style={tw`text-[9px] text-chocolateBrownMuted`}>XAF</Text>
                      </View>
                    </View>
                  </View>

                  {/* Details Rows */}
                  <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-4 mb-4 shadow-sm`}>
                    <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-2`}>
                      Customer Information
                    </Text>
                    {[
                      { label: 'Full Name', value: selectedCustomer.name },
                      { label: 'Email Address', value: selectedCustomer.email },
                      { label: 'Phone Number', value: selectedCustomer.phone || 'N/A' },
                      { label: 'Delivery Address', value: selectedCustomer.deliveryAddress || 'Yaoundé, Cameroon' },
                      { label: 'Member Since', value: selectedCustomer.registeredAt ? formatDate(selectedCustomer.registeredAt) : 'Recent' },
                      { label: 'Last Order', value: selectedCustomer.lastOrderDate ? `${formatDate(selectedCustomer.lastOrderDate)} at ${formatTime(selectedCustomer.lastOrderDate)}` : 'No orders placed yet' },
                    ].map((row) => (
                      <View key={row.label} style={tw`py-2.5 border-b border-vanillaCreamDark/60 flex-row items-center justify-between`}>
                        <Text style={tw`text-xs text-chocolateBrownMuted font-bold`}>{row.label}</Text>
                        <Text style={tw`text-xs font-black text-chocolateBrown text-right flex-1 ml-4`} numberOfLines={2}>
                          {row.value}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {/* Related Orders Section */}
                  {(() => {
                    const custOrders = orders.filter(
                      (o) =>
                        (o.customerName && o.customerName.toLowerCase() === selectedCustomer.name.toLowerCase()) ||
                        (selectedCustomer.phone && o.phoneNumber === selectedCustomer.phone)
                    );
                    if (custOrders.length === 0) return null;
                    return (
                      <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-4 mb-6 shadow-sm`}>
                        <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-3`}>
                          Order History ({custOrders.length})
                        </Text>
                        {custOrders.map((ord) => (
                          <TouchableOpacity
                            key={ord.id}
                            onPress={() => {
                              setCustomerDetailVisible(false);
                              setSelectedOrderDetails(ord);
                              setOrderDetailsVisible(true);
                              setAdminTab('orders');
                            }}
                            style={tw`p-3 bg-vanillaCream rounded-2xl border border-vanillaCreamDark mb-2 flex-row items-center justify-between`}
                          >
                            <View style={tw`flex-1`}>
                              <View style={tw`flex-row items-center gap-2 mb-0.5`}>
                                <Text style={tw`text-xs font-black text-chocolateBrown`}>{ord.id}</Text>
                                <View style={tw`bg-pistachioGreenLight px-2 py-0.5 rounded-md`}>
                                  <Text style={tw`text-[9px] font-black text-green-800 uppercase`}>{ord.status}</Text>
                                </View>
                              </View>
                              <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                                {formatDate(ord.createdAt)} · {ord.items.length} item{ord.items.length !== 1 ? 's' : ''}
                              </Text>
                            </View>
                            <View style={tw`items-end flex-row items-center gap-1.5`}>
                              <Text style={tw`text-xs font-black text-chocolateBrown`}>
                                {ord.totalAmount.toLocaleString()} XAF
                              </Text>
                              <Ionicons name="chevron-forward" size={14} color={COLORS.chocolateBrownMuted} />
                            </View>
                          </TouchableOpacity>
                        ))}
                      </View>
                    );
                  })()}
                </ScrollView>
              </View>
            )}
          </Modal>
        </View>
      )}

      {/* ══════════════════ SETTINGS TAB ══════════════════ */}
      {adminTab === 'settings' && (
        <ScrollView style={tw`flex-1 bg-vanillaCream`} showsVerticalScrollIndicator={false}>
          {/* Header */}
          <View style={tw`px-5 pt-4 pb-3 bg-white border-b border-vanillaCreamDark`}>
            <View style={tw`flex-row items-center justify-between`}>
              <View>
                <Text style={tw`text-xl font-black text-chocolateBrown`}>⚙️ Business Settings</Text>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  Configure store info, hours, delivery & ordering rules
                </Text>
              </View>
              <TouchableOpacity onPress={fetchSettings} style={tw`p-2`} disabled={settingsLoading}>
                {settingsLoading ? (
                  <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                ) : (
                  <Ionicons name="refresh-outline" size={20} color={COLORS.strawberryPink} />
                )}
              </TouchableOpacity>
            </View>
          </View>

          <View style={tw`p-5 gap-4`}>
            {/* 1. Identity & Branding */}
            <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-5 shadow-sm`}>
              <Text style={tw`text-sm font-black text-chocolateBrown mb-4`}>🏢 Identity & Branding</Text>

              {/* Logo Upload Section */}
              <View style={tw`flex-row items-center gap-4 mb-4 pb-4 border-b border-vanillaCreamDark/60`}>
                <View style={tw`relative`}>
                  {settings.logoUrl ? (
                    <Image source={{ uri: settings.logoUrl }} style={tw`w-20 h-20 rounded-2xl`} resizeMode="cover" />
                  ) : (
                    <View style={tw`w-20 h-20 rounded-2xl bg-vanillaCream items-center justify-center border border-vanillaCreamDark`}>
                      <Ionicons name="image-outline" size={32} color={COLORS.chocolateBrownMuted} />
                    </View>
                  )}
                  {logoUploading && (
                    <View style={tw`absolute inset-0 bg-black/40 rounded-2xl items-center justify-center`}>
                      <ActivityIndicator size="small" color="#fff" />
                    </View>
                  )}
                </View>

                <View style={tw`flex-1`}>
                  <Text style={tw`text-xs font-black text-chocolateBrown mb-1`}>Business Logo</Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted mb-2`}>
                    Uploaded directly to Cloudinary and displayed across the customer app.
                  </Text>
                  <TouchableOpacity
                    onPress={handleUploadLogo}
                    disabled={logoUploading}
                    style={tw`self-start bg-strawberryPink/10 border border-strawberryPink/30 px-3 py-1.5 rounded-xl flex-row items-center gap-1.5`}
                  >
                    <Ionicons name="cloud-upload-outline" size={13} color={COLORS.strawberryPink} />
                    <Text style={tw`text-xs font-bold text-strawberryPink`}>
                      {logoUploading ? 'Uploading…' : 'Upload New Logo'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Business Name */}
              <View style={tw`mb-3`}>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>BUSINESS NAME</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-sm font-bold text-chocolateBrown border border-vanillaCreamDark`}
                  value={settings.businessName}
                  onChangeText={(text) => setSettings((prev) => ({ ...prev, businessName: text }))}
                  placeholder="e.g. Best Cream"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>

              {/* Tagline */}
              <View>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>TAGLINE / SLOGAN</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                  value={settings.tagline || ''}
                  onChangeText={(text) => setSettings((prev) => ({ ...prev, tagline: text }))}
                  placeholder="e.g. Handcrafted Ice Creams & Hot Fluffy Pancakes"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>
            </View>

            {/* 2. Contact & Address */}
            <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-5 shadow-sm`}>
              <Text style={tw`text-sm font-black text-chocolateBrown mb-4`}>📍 Contact & Address</Text>

              {/* Phone */}
              <View style={tw`mb-3`}>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>BUSINESS PHONE NUMBER</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                  value={settings.phone}
                  onChangeText={(text) => setSettings((prev) => ({ ...prev, phone: text }))}
                  placeholder="+237 6XX XXX XXX"
                  keyboardType="phone-pad"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>

              {/* Email */}
              <View style={tw`mb-3`}>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>BUSINESS EMAIL</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                  value={settings.email}
                  onChangeText={(text) => setSettings((prev) => ({ ...prev, email: text }))}
                  placeholder="contact@bestcream.cm"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>

              {/* Physical Address */}
              <View>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>PHYSICAL STORE ADDRESS</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs text-chocolateBrown border border-vanillaCreamDark`}
                  value={settings.address}
                  onChangeText={(text) => setSettings((prev) => ({ ...prev, address: text }))}
                  placeholder="Store location in Yaoundé"
                  multiline
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>
            </View>

            {/* 3. Opening Hours & Operating Days */}
            <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-5 shadow-sm`}>
              <Text style={tw`text-sm font-black text-chocolateBrown mb-4`}>⏰ Hours & Operating Days</Text>

              {/* Hours row */}
              <View style={tw`flex-row gap-3 mb-4`}>
                <View style={tw`flex-1`}>
                  <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>OPENING TIME</Text>
                  <TextInput
                    style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs font-bold text-chocolateBrown border border-vanillaCreamDark text-center`}
                    value={settings.openingTime}
                    onChangeText={(text) => setSettings((prev) => ({ ...prev, openingTime: text }))}
                    placeholder="08:00"
                    placeholderTextColor={COLORS.chocolateBrownMuted}
                  />
                </View>
                <View style={tw`flex-1`}>
                  <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>CLOSING TIME</Text>
                  <TextInput
                    style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs font-bold text-chocolateBrown border border-vanillaCreamDark text-center`}
                    value={settings.closingTime}
                    onChangeText={(text) => setSettings((prev) => ({ ...prev, closingTime: text }))}
                    placeholder="22:00"
                    placeholderTextColor={COLORS.chocolateBrownMuted}
                  />
                </View>
              </View>

              {/* Operating Days */}
              <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-2`}>OPERATING DAYS</Text>
              <View style={tw`flex-row flex-wrap gap-2`}>
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => {
                  const isSelected = settings.operatingDays.includes(day);
                  return (
                    <TouchableOpacity
                      key={day}
                      onPress={() => {
                        const updated = isSelected
                          ? settings.operatingDays.filter((d) => d !== day)
                          : [...settings.operatingDays, day];
                        setSettings((prev) => ({ ...prev, operatingDays: updated }));
                      }}
                      style={[
                        tw`px-3 py-2 rounded-2xl border items-center min-w-[42px]`,
                        isSelected ? tw`bg-chocolateBrown border-chocolateBrown` : tw`bg-vanillaCream border-vanillaCreamDark`,
                      ]}
                    >
                      <Text style={[tw`text-xs font-bold`, isSelected ? tw`text-white` : tw`text-chocolateBrownMuted`]}>
                        {day}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={tw`text-[10px] text-chocolateBrownMuted mt-2`}>
                Open {settings.operatingDays.length} day{settings.operatingDays.length !== 1 ? 's' : ''} a week ({settings.operatingDays.join(', ') || 'None'})
              </Text>
            </View>

            {/* 4. Delivery & Order Rules */}
            <View style={tw`bg-white rounded-3xl border border-vanillaCreamDark p-5 shadow-sm`}>
              <Text style={tw`text-sm font-black text-chocolateBrown mb-4`}>🚚 Delivery & Order Rules</Text>

              {/* Delivery Availability Toggle */}
              <View style={tw`flex-row items-center justify-between py-2 border-b border-vanillaCreamDark/60`}>
                <View style={tw`flex-1 mr-3`}>
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>Home Delivery Availability</Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted mt-0.5`}>
                    When turned on, customers can place delivery orders.
                  </Text>
                </View>
                <Switch
                  value={settings.isDeliveryAvailable}
                  onValueChange={(val) => setSettings((prev) => ({ ...prev, isDeliveryAvailable: val }))}
                  trackColor={{ false: '#D1C4B0', true: COLORS.pistachioGreen }}
                />
              </View>

              {/* In-Store Pickup Toggle */}
              <View style={tw`flex-row items-center justify-between py-2 border-b border-vanillaCreamDark/60`}>
                <View style={tw`flex-1 mr-3`}>
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>Store Pickup Availability</Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted mt-0.5`}>
                    Allow customers to order ahead and pick up in store.
                  </Text>
                </View>
                <Switch
                  value={settings.isPickupAvailable}
                  onValueChange={(val) => setSettings((prev) => ({ ...prev, isPickupAvailable: val }))}
                  trackColor={{ false: '#D1C4B0', true: COLORS.pistachioGreen }}
                />
              </View>

              {/* Base Delivery Fee */}
              <View style={tw`mt-3 mb-3`}>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>BASE DELIVERY CHARGE (XAF)</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs font-bold text-chocolateBrown border border-vanillaCreamDark`}
                  value={String(settings.baseDeliveryFee ?? 1000)}
                  onChangeText={(text) => {
                    const parsed = parseInt(text.replace(/[^0-9]/g, '')) || 0;
                    setSettings((prev) => ({ ...prev, baseDeliveryFee: parsed }));
                  }}
                  keyboardType="numeric"
                  placeholder="1000"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>

              {/* Minimum Order Amount */}
              <View>
                <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-1`}>MINIMUM ORDER AMOUNT (XAF)</Text>
                <TextInput
                  style={tw`bg-vanillaCream rounded-2xl px-3.5 py-2.5 text-xs font-bold text-chocolateBrown border border-vanillaCreamDark`}
                  value={String(settings.minOrderAmount ?? 2000)}
                  onChangeText={(text) => {
                    const parsed = parseInt(text.replace(/[^0-9]/g, '')) || 0;
                    setSettings((prev) => ({ ...prev, minOrderAmount: parsed }));
                  }}
                  keyboardType="numeric"
                  placeholder="2000"
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
              </View>
            </View>

            {/* Save Button */}
            <TouchableOpacity
              onPress={handleSaveSettings}
              disabled={settingsSaving}
              style={tw`bg-strawberryPink py-4 rounded-3xl items-center flex-row justify-center gap-2 shadow-md mb-8`}
              activeOpacity={0.8}
            >
              {settingsSaving ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="checkmark-circle-outline" size={18} color="#fff" />
                  <Text style={tw`text-white text-sm font-black`}>Save Changes</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* ══ Order Details Modal ══ */}
      <OrderDetailsModal
        order={selectedOrderDetails}
        visible={orderDetailsVisible}
        onClose={() => setOrderDetailsVisible(false)}
        onUpdateStatus={handleUpdateStatus}
        onDelete={handleDeleteOrder}
        actionLoading={actionLoading}
      />
    </View>
  );
}