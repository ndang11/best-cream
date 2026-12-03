import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Text,
  View,
  ScrollView,
  Image,
  TouchableOpacity,
  TextInput,
  SafeAreaView,
  ActivityIndicator,
  Modal,
  Alert,
  Platform,
  RefreshControl,
  StatusBar as RNStatusBar,
  Dimensions,
  Animated,
  StyleSheet,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ExpoLocation from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import type { MenuItem, ApiResponse, Order, ProductCategory, DailyMenu, BusinessSettings } from '@best-cream/shared';
import { resolveOfferDetails } from '@best-cream/shared';
import ProductDetailsScreen, { CustomizedOrderItem } from './ProductDetailsScreen';
import YaoundeMapView from '../components/YaoundeMapView';
import OrderTrackingModal from '../components/OrderTrackingModal';
import { downloadReceiptPdf } from '../utils/receipt';
import { useLanguage } from '../context/LanguageContext';
import LanguageSelector from '../components/LanguageSelector';
import { onSocketEvent } from '../lib/socket';
import type { Language, TranslationKey } from '../utils/i18n';
import { tw } from '../theme/tailwind';
import { COLORS } from '../theme/colors';
import {
  STORE_LOCATION,
  haversineDistanceKm,
  getDeliveryTier,
  geocodeAddress,
  formatDistance,
  formatXAF,
  YAOUNDE_LANDMARKS,
  type DeliveryTier,
} from '../utils/location';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const BRAND_LOGO = require('../../assets/splash-hero.jpg');
const CARD_WIDTH = (SCREEN_WIDTH - 44) / 2;

// Cart item type — preserves full customization
interface CartItem {
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  flavor: string;
  category: ProductCategory;
  specialNotes?: string;
  servingStyle?: string;
  sizeOption?: string;
  pancakeStyle?: string;
  selectedToppings: { name: string; price: number }[];
}

interface DashboardScreenProps {
  apiUrl: string;
  onLogout: () => void;
  userEmail?: string;
  userName?: string;
  authToken?: string;
  isNewUser?: boolean;
}

type TabType = 'menu' | 'orders' | 'deals' | 'profile';
type CategoryFilter = 'all' | ProductCategory;
type OrderFilterType = 'all' | 'active' | 'pending' | 'completed';

function formatOrderDate(iso: string, lang: Language = 'en'): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return lang === 'fr' ? 'Récent' : 'Recent';
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (isToday) return lang === 'fr' ? `Aujourd'hui à ${time}` : `Today at ${time}`;
    return `${d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short' })}, ${time}`;
  } catch {
    return lang === 'fr' ? 'Récent' : 'Recent';
  }
}

function getOrderStatusInfo(status: Order['status'], t: (key: TranslationKey) => string) {
  switch (status) {
    case 'accepted':
    case 'approved':
      return {
        label: 'Accepted',
        emoji: '✅',
        step: 2,
        bg: 'bg-pistachioGreenLight',
        border: 'border-pistachioGreen',
        text: 'text-chocolateBrown',
        icon: 'checkmark-circle-outline' as const,
        iconColor: COLORS.pistachioGreen,
      };
    case 'preparing':
      return {
        label: t('preparingStatus'),
        emoji: '👨‍🍳',
        step: 2,
        bg: 'bg-orange-50',
        border: 'border-orange-300',
        text: 'text-orange-800',
        icon: 'flame-outline' as const,
        iconColor: '#EA580C',
      };
    case 'ready':
      return {
        label: 'Ready',
        emoji: '🎉',
        step: 3,
        bg: 'bg-blue-50',
        border: 'border-blue-300',
        text: 'text-blue-800',
        icon: 'bag-check-outline' as const,
        iconColor: '#2563EB',
      };
    case 'out-for-delivery':
      return {
        label: 'On the Way',
        emoji: '🛵',
        step: 3,
        bg: 'bg-purple-50',
        border: 'border-purple-300',
        text: 'text-purple-800',
        icon: 'bicycle-outline' as const,
        iconColor: '#7C3AED',
      };
    case 'completed':
    case 'received':
      return {
        label: t('delivered'),
        emoji: '🎉',
        step: 4,
        bg: 'bg-emerald-50',
        border: 'border-emerald-300',
        text: 'text-emerald-800',
        icon: 'checkmark-done-circle' as const,
        iconColor: '#059669',
      };
    case 'rejected':
    case 'cancelled':
      return {
        label: 'Cancelled',
        emoji: '❌',
        step: 0,
        bg: 'bg-red-50',
        border: 'border-red-300',
        text: 'text-red-700',
        icon: 'close-circle-outline' as const,
        iconColor: '#DC2626',
      };
    case 'pending':
    default:
      return {
        label: t('pendingStatus'),
        emoji: '⏳',
        step: 1,
        bg: 'bg-butterYellowLight',
        border: 'border-butterYellow',
        text: 'text-amber-800',
        icon: 'time-outline' as const,
        iconColor: '#B45309',
      };
  }
}

export default function DashboardScreen({
  apiUrl,
  onLogout,
  userEmail,
  userName = 'Sweet Tooth',
  authToken,
  isNewUser = false,
}: DashboardScreenProps) {
  const { t, language } = useLanguage();
  const [activeTab, setActiveTab] = useState<TabType>('menu');
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('all');
  const [sortBy, setSortBy] = useState<'default' | 'price-asc' | 'price-desc' | 'popular' | 'new'>('default');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [selectedProductForDetails, setSelectedProductForDetails] = useState<MenuItem | null>(null);
  const [dailyMenu, setDailyMenu] = useState<DailyMenu | null>(null);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings | null>(null);
  const [specialSlideIndex, setSpecialSlideIndex] = useState(0);
  const [specialBannerWidth, setSpecialBannerWidth] = useState(SCREEN_WIDTH - 40);
  const specialSlideAnim = useRef(new Animated.Value(0)).current;

  // Cart & Order State
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartModalVisible, setIsCartModalVisible] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'mtn-momo' | 'orange-money'>('mtn-momo');
  const [phoneNumber, setPhoneNumber] = useState('+237 670 123 456');
  const [customerName, setCustomerName] = useState(userName || '');
  const [orderType, setOrderType] = useState<'delivery' | 'pickup'>('delivery');
  const [preferredTime, setPreferredTime] = useState('');
  const [orderInstructions, setOrderInstructions] = useState('');

  // Profile State
  const [profilePicture, setProfilePicture] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(userName || 'Sweet Tooth');
  const [editName, setEditName] = useState(userName || 'Sweet Tooth');
  const [editPhone, setEditPhone] = useState('+237 670 123 456');
  const [editEmail, setEditEmail] = useState(userEmail || '');
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [selectedOrderForTracking, setSelectedOrderForTracking] = useState<Order | null>(null);
  const [orderFilter, setOrderFilter] = useState<OrderFilterType>('all');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [refreshingOrders, setRefreshingOrders] = useState(false);
  const [downloadingOrderId, setDownloadingOrderId] = useState<string | null>(null);

  // Location & Delivery State
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [locationLoading, setLocationLoading] = useState(false);
  const [isLocationModalVisible, setIsLocationModalVisible] = useState(false);
  const [isMapExpanded, setIsMapExpanded] = useState(true);
  const [locationResult, setLocationResult] = useState<{
    distanceKm: number;
    tier: DeliveryTier;
    displayName: string;
    source: 'gps' | 'address';
    latitude?: number;
    longitude?: number;
  } | null>(null);

  // Fetch Menu from Server
  const fetchMenu = async () => {
    try {
      setLoading(true);
      // First check for today's published daily menu
      try {
        const dailyRes = await fetch(`${apiUrl}/api/menu/daily`);
        const dailyJson = await dailyRes.json();
        if (dailyJson.success && dailyJson.data) {
          setDailyMenu(dailyJson.data.menu);
          if (Array.isArray(dailyJson.data.items) && dailyJson.data.items.length > 0) {
            setMenuItems(dailyJson.data.items);
            return;
          }
        } else {
          setDailyMenu(null);
        }
      } catch {}

      const res = await fetch(`${apiUrl}/api/menu`);
      const json: ApiResponse<MenuItem[]> = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setMenuItems(json.data);
      }
    } catch {
      // Live data only — keep empty or previously fetched menu
    } finally {
      setLoading(false);
    }
  };

  // Fetch Orders from Server (scoped to logged-in customer)
  const fetchOrders = async () => {
    try {
      const query = userEmail ? `?customerEmail=${encodeURIComponent(userEmail)}` : '';
      const res = await fetch(`${apiUrl}/api/orders${query}`);
      const json: ApiResponse<Order[]> = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setOrders(json.data);
      }
    } catch {
      // Live data only — no mock fallback orders
    } finally {
      setRefreshingOrders(false);
    }
  };

  // Fetch Business Settings
  const fetchSettings = async () => {
    try {
      const res = await fetch(`${apiUrl}/api/settings`);
      const json = await res.json();
      if (json.success && json.data) {
        setBusinessSettings(json.data);
      }
    } catch {}
  };

  const handleRefreshOrders = () => {
    setRefreshingOrders(true);
    fetchOrders();
  };

  const handleReorder = (order: Order) => {
    setCart((prev) => {
      const next = [...prev];
      order.items.forEach((item) => {
        const toppings = item.selectedToppings || [];
        const existing = next.find(
          (ci) =>
            ci.menuItemId === item.menuItemId &&
            ci.specialNotes === item.specialNotes &&
            ci.servingStyle === item.servingStyle &&
            ci.sizeOption === item.sizeOption &&
            ci.pancakeStyle === item.pancakeStyle &&
            JSON.stringify(ci.selectedToppings) === JSON.stringify(toppings)
        );
        if (existing) {
          existing.quantity += item.quantity;
        } else {
          next.push({
            menuItemId: item.menuItemId,
            name: item.name,
            price: item.price,
            quantity: item.quantity,
            flavor: item.flavor || '',
            category: item.category,
            specialNotes: item.specialNotes,
            servingStyle: item.servingStyle,
            sizeOption: item.sizeOption,
            pancakeStyle: item.pancakeStyle,
            selectedToppings: toppings,
          });
        }
      });
      return next;
    });
    Alert.alert(
      'Items Added to Cart! 🛒',
      `Added ${order.items.length} item(s) from order ${order.id} to your cart.`,
      [
        { text: 'Keep Browsing', style: 'cancel' },
        {
          text: 'View Cart & Pay',
          onPress: () => {
            setActiveTab('menu');
            setIsCartModalVisible(true);
          },
        },
      ]
    );
  };

  const handleDownloadReceipt = async (order: Order) => {
    setDownloadingOrderId(order.id);
    await downloadReceiptPdf(order, language);
    setDownloadingOrderId(null);
  };

  const orderCounts = {
    all: orders.length,
    active: orders.filter((o) => o.status !== 'completed' && (o.status as string) !== 'received' && o.status !== 'rejected' && o.status !== 'cancelled').length,
    pending: orders.filter((o) => o.status === 'pending').length,
    completed: orders.filter((o) => o.status === 'completed' || (o.status as string) === 'received').length,
  };

  const filteredOrders = orders.filter((order) => {
    if (orderFilter === 'active' && (order.status === 'completed' || (order.status as string) === 'received' || order.status === 'rejected' || order.status === 'cancelled')) {
      return false;
    }
    if (orderFilter === 'pending' && order.status !== 'pending') {
      return false;
    }
    if (orderFilter === 'completed' && order.status !== 'completed' && (order.status as string) !== 'received') {
      return false;
    }

    if (!orderSearchQuery.trim()) return true;
    const query = orderSearchQuery.toLowerCase();
    const matchesId = order.id.toLowerCase().includes(query);
    const matchesAddress = order.deliveryAddress?.toLowerCase().includes(query) ?? false;
    const matchesItems = order.items.some(
      (item) => item.name.toLowerCase().includes(query) || (item.flavor && item.flavor.toLowerCase().includes(query))
    );
    const matchesPhone = order.phoneNumber?.toLowerCase().includes(query) ?? false;
    return matchesId || matchesAddress || matchesItems || matchesPhone;
  });

  useEffect(() => {
    fetchMenu();
    fetchOrders();
    fetchSettings();
  }, []);

  // Real-time Socket.IO updates for customer orders, live menu/offers & store settings
  useEffect(() => {
    const unsubStatus = onSocketEvent<Order>('order:status_updated', (updated) => {
      setOrders((prev) =>
        prev.some((o) => o.id === updated.id)
          ? prev.map((o) => (o.id === updated.id ? updated : o))
          : prev
      );
    });
    const unsubSettings = onSocketEvent<BusinessSettings>('settings:updated', (updatedSettings) => {
      if (updatedSettings) {
        setBusinessSettings(updatedSettings);
      }
    });
    const unsubMenu = onSocketEvent<MenuItem[]>('menu:updated', (updatedMenu) => {
      if (Array.isArray(updatedMenu)) {
        setMenuItems(updatedMenu);
      }
    });
    return () => {
      unsubStatus();
      unsubSettings();
      unsubMenu();
    };
  }, []);

  // Debounce search query (300ms delay)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim().toLowerCase());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const totalCartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const totalCartPrice = cart.reduce((total, item) => total + item.price * item.quantity, 0);

  const cartDeliveryFee = orderType === 'pickup' ? 0 : (locationResult?.tier.fee ?? 0);

  // Simple add (from menu list or offer quick-claim, honoring live offer discount)
  const addToCartSimple = (id: string, offerNote?: string) => {
    const item = menuItems.find((m) => m.id === id);
    if (!item || !item.inStock) return;
    const offer = resolveOfferDetails(item);
    const noteText = offerNote || (offer.isOffer ? `${offer.badgeText}: ${offer.promoSummary}` : undefined);
    setCart((prev) => {
      const existing = prev.find((ci) => ci.menuItemId === id && (ci.specialNotes || '') === (noteText || ''));
      if (existing) {
        return prev.map((ci) =>
          ci.menuItemId === id && (ci.specialNotes || '') === (noteText || '')
            ? { ...ci, quantity: ci.quantity + 1 }
            : ci
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          price: offer.offerPrice,
          quantity: 1,
          flavor: item.flavor,
          category: item.category,
          specialNotes: noteText,
          selectedToppings: [],
        },
      ];
    });
  };

  const claimSpecialOffer = (deal: MenuItem) => {
    if (!deal.inStock) {
      Alert.alert('Sold Out', 'Sorry, this special offer is currently sold out.');
      return;
    }
    const offer = resolveOfferDetails(deal);
    addToCartSimple(deal.id, `${offer.badgeText} — ${offer.promoSummary}`);
    Alert.alert(
      'Offer Added to Cart 🎉',
      `${deal.name} (${offer.offerPrice.toLocaleString()} XAF${offer.savingsAmount > 0 ? ` • Saved ${offer.savingsAmount.toLocaleString()} XAF` : ''}) added to your cart.`,
      [
        { text: 'Keep Browsing', style: 'cancel' },
        { text: 'View Cart & Pay', onPress: () => setIsCartModalVisible(true) },
      ]
    );
  };

  const removeFromCartSimple = (id: string) => {
    setCart((prev) => {
      const existing = prev.find((ci) => ci.menuItemId === id);
      if (!existing) return prev;
      if (existing.quantity > 1) {
        return prev.map((ci) =>
          ci.menuItemId === id ? { ...ci, quantity: ci.quantity - 1 } : ci
        );
      }
      return prev.filter((ci) => ci.menuItemId !== id);
    });
  };

  // Remove a specific cart item by index
  const removeFromCartByIndex = (index: number) => {
    setCart((prev) => {
      if (prev[index].quantity > 1) {
        return prev.map((ci, i) =>
          i === index ? { ...ci, quantity: ci.quantity - 1 } : ci
        );
      }
      return prev.filter((_, i) => i !== index);
    });
  };

  const clearCart = () => setCart([]);

  // Delete an order with confirmation
  const deleteOrder = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    const activeStatuses = ['accepted', 'preparing', 'ready', 'out-for-delivery'];
    if (target && activeStatuses.includes(target.status)) {
      Alert.alert(
        'Order In Progress',
        'Orders currently being prepared or delivered cannot be deleted. Please contact the shop if you need help.'
      );
      return;
    }

    Alert.alert(
      'Delete Order',
      'Are you sure you want to remove this order?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await fetch(`${apiUrl}/api/orders/${orderId}`, { method: 'DELETE' });
              const json = await res.json();
              if (!res.ok && json?.message) {
                Alert.alert('Cannot Delete', json.message);
                return;
              }
            } catch {
              // Offline fallback: remove locally
            }
            setOrders((prev) => prev.filter((o) => o.id !== orderId));
          },
        },
      ],
      { cancelable: true }
    );
  };

  // ── Location: use GPS automatically ─────────────────────────────────────────
  const detectGPSLocation = async () => {
    setLocationLoading(true);
    setLocationResult(null);
    try {
      const { status } = await ExpoLocation.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Location Permission Denied',
          'Please enable location access in your device settings, or type your address manually below.'
        );
        setLocationLoading(false);
        return;
      }
      const pos = await ExpoLocation.getCurrentPositionAsync({ accuracy: ExpoLocation.Accuracy.Balanced });
      const { latitude, longitude } = pos.coords;
      const distanceKm = haversineDistanceKm(latitude, longitude, STORE_LOCATION.latitude, STORE_LOCATION.longitude);
      const tier = getDeliveryTier(distanceKm);

      // Reverse-geocode the GPS coords to get a readable address
      const [place] = await ExpoLocation.reverseGeocodeAsync({ latitude, longitude });
      const displayName = [place?.street, place?.district, place?.city]
        .filter(Boolean)
        .join(', ') || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;

      setDeliveryAddress(displayName);
      setLocationResult({ distanceKm, tier, displayName, source: 'gps', latitude, longitude });
    } catch {
      Alert.alert('GPS Error', 'Could not get your location. Please type your address instead.');
    } finally {
      setLocationLoading(false);
    }
  };

  // ── Location: geocode a typed address via Nominatim (OpenStreetMap — FREE) ──
  const geocodeManualAddress = async () => {
    if (!deliveryAddress.trim()) {
      Alert.alert('Enter Address', 'Please type your delivery address first.');
      return;
    }
    setLocationLoading(true);
    setLocationResult(null);
    try {
      const result = await geocodeAddress(deliveryAddress.trim());
      if (!result) {
        Alert.alert(
          'Address Not Found',
          'Could not locate that address in Yaoundé. Try a nearby landmark or neighbourhood name.'
        );
        setLocationLoading(false);
        return;
      }
      const distanceKm = haversineDistanceKm(
        result.latitude, result.longitude,
        STORE_LOCATION.latitude, STORE_LOCATION.longitude
      );
      const tier = getDeliveryTier(distanceKm);
      setLocationResult({
        distanceKm,
        tier,
        displayName: result.displayName,
        source: 'address',
        latitude: result.latitude,
        longitude: result.longitude,
      });
    } catch {
      Alert.alert('Geocoding Error', 'Could not look up the address. Check your connection and try again.');
    } finally {
      setLocationLoading(false);
    }
  };

  // ── Location: one-tap Yaoundé quarter selection ────────────────────────────
  const selectQuarter = async (quarter: string) => {
    setDeliveryAddress(quarter);
    setLocationLoading(true);
    try {
      const result = await geocodeAddress(quarter);
      if (!result) {
        Alert.alert('Address Not Found', `Could not locate ${quarter} in Yaoundé.`);
        return;
      }
      const distanceKm = haversineDistanceKm(
        result.latitude,
        result.longitude,
        STORE_LOCATION.latitude,
        STORE_LOCATION.longitude
      );
      const tier = getDeliveryTier(distanceKm);
      setLocationResult({
        distanceKm,
        tier,
        displayName: result.displayName,
        source: 'address',
        latitude: result.latitude,
        longitude: result.longitude,
      });
    } catch {
      Alert.alert('Error', 'Could not compute distance.');
    } finally {
      setLocationLoading(false);
    }
  };

  // ── Location: User taps directly on the interactive map ──────────────────
  const handleMapSelectCoordinates = async (lat: number, lon: number) => {
    setLocationLoading(true);
    try {
      const distanceKm = haversineDistanceKm(
        lat, lon,
        STORE_LOCATION.latitude, STORE_LOCATION.longitude
      );
      const tier = getDeliveryTier(distanceKm);

      let displayName = `${lat.toFixed(4)}, ${lon.toFixed(4)} (Yaoundé)`;
      try {
        const [place] = await ExpoLocation.reverseGeocodeAsync({ latitude: lat, longitude: lon });
        if (place) {
          const formatted = [place.street, place.district, place.city].filter(Boolean).join(', ');
          if (formatted) displayName = formatted;
        }
      } catch {
        // Fallback to formatted coordinates
      }

      setDeliveryAddress(displayName);
      setLocationResult({
        distanceKm,
        tier,
        displayName,
        source: 'gps',
        latitude: lat,
        longitude: lon,
      });
    } catch {
      Alert.alert('Map Error', 'Could not select this point on the map.');
    } finally {
      setLocationLoading(false);
    }
  };

  // ── Profile: compute local persistent cache path ──────────────────────────
  const getLocalAvatarPath = useCallback(() => {
    const clean = (userEmail || 'customer').replace(/[^a-zA-Z0-9]/g, '_');
    return `${FileSystem.documentDirectory}avatar_${clean}.jpg`;
  }, [userEmail]);

  // Sync initial name/email props when authenticated user changes
  useEffect(() => {
    if (userName && userName !== 'Sweet Tooth') {
      setDisplayName(userName);
      setEditName(userName);
      setCustomerName(userName);
    }
    if (userEmail) {
      setEditEmail(userEmail);
    }
  }, [userName, userEmail]);

  // ── Profile: load persistent avatar & profile on mount ────────────────────
  useEffect(() => {
    let isMounted = true;
    const loadProfile = async () => {
      // 1. Check local device cache first for instant display
      try {
        const localPath = getLocalAvatarPath();
        const fileInfo = await FileSystem.getInfoAsync(localPath);
        if (fileInfo.exists && isMounted) {
          setProfilePicture(localPath);
        }
      } catch (_) { }

      // 2. Fetch latest profile (including authenticated user's name) from server
      if (apiUrl && (userEmail || authToken)) {
        try {
          const query = userEmail ? `?email=${encodeURIComponent(userEmail)}` : '';
          const headers: Record<string, string> = {};
          if (authToken) {
            headers.Authorization = `Bearer ${authToken}`;
          }
          const res = await fetch(`${apiUrl}/api/profile${query}`, { headers });
          const json = await res.json();
          if (json.success && json.data && isMounted) {
            if (json.data.avatarUrl) {
              setProfilePicture(json.data.avatarUrl);
              // Cache locally if remote HTTP URL
              if (json.data.avatarUrl.startsWith('http')) {
                try {
                  const localPath = getLocalAvatarPath();
                  await FileSystem.downloadAsync(json.data.avatarUrl, localPath);
                } catch (_) { }
              }
            }
            const fetchedName = typeof json.data.name === 'string' ? json.data.name.trim() : '';
            const isGenericPlaceholder = fetchedName === '' || fetchedName === 'Valued Customer';
            if (!isGenericPlaceholder || !userName || userName === 'Sweet Tooth') {
              if (fetchedName) {
                setDisplayName(fetchedName);
                setEditName(fetchedName);
                setCustomerName(fetchedName);
              }
            }
            if (json.data.phone) {
              setEditPhone(json.data.phone);
              setPhoneNumber(json.data.phone);
            }
            if (json.data.email) {
              setEditEmail(json.data.email);
            }
          }
        } catch (_) { }
      }
    };
    loadProfile();
    return () => {
      isMounted = false;
    };
  }, [apiUrl, userEmail, userName, authToken, getLocalAvatarPath]);

  // ── Profile: pick & upload profile picture (with full persistence) ────────
  const pickProfilePicture = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        'Permission Required',
        'Please allow access to your photos to upload a profile picture.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
      base64: true,
    });
    if (!result.canceled && result.assets[0]) {
      const pickedUri = result.assets[0].uri;
      const base64Data = result.assets[0].base64;

      // 1. Optimistic UI update
      setProfilePicture(pickedUri);
      setUploadingAvatar(true);

      // 2. Persist to local FileSystem immediately
      try {
        const localPath = getLocalAvatarPath();
        await FileSystem.copyAsync({
          from: pickedUri,
          to: localPath,
        });
        setProfilePicture(localPath);
      } catch (e) {
        console.warn('Local avatar caching error:', e);
      }

      // 3. Upload and persist to Backend / Cloudinary / Supabase
      if (apiUrl) {
        try {
          const payload = {
            email: userEmail || 'customer@bestcream.com',
            base64: base64Data,
            image: pickedUri,
          };
          const res = await fetch(`${apiUrl}/api/profile/upload-avatar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const json = await res.json();
          if (json.success && json.data?.avatarUrl) {
            setProfilePicture(json.data.avatarUrl);
          }
          Alert.alert('Profile Picture Saved ✨', 'Your new profile photo has been saved and synced.');
        } catch (err) {
          Alert.alert('Saved Offline', 'Your profile picture has been saved on this device.');
        } finally {
          setUploadingAvatar(false);
        }
      } else {
        setUploadingAvatar(false);
        Alert.alert('Profile Picture Saved', 'Your photo has been saved to your device.');
      }
    }
  };

  // ── Profile: save edited details ──────────────────────────────────────────
  const saveProfile = async () => {
    setSavingProfile(true);
    const updatedName = editName.trim() || displayName;
    const updatedPhone = editPhone.trim();
    const updatedEmail = editEmail.trim() || userEmail;

    setDisplayName(updatedName);
    setCustomerName(updatedName);

    if (apiUrl) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }
        await fetch(`${apiUrl}/api/profile`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            email: updatedEmail,
            name: updatedName,
            phone: updatedPhone,
            avatarUrl: profilePicture,
          }),
        });
      } catch (_) { }
    }
    setSavingProfile(false);
    setIsEditingProfile(false);
    Alert.alert('Profile Updated 🎉', 'Your profile details have been saved.');
  };

  // ── Close cart modal ────────────────────────────────────────────────────────
  const closeCartModal = () => {
    setIsCartModalVisible(false);
  };

  // Place Order with MTN MoMo / Orange Money
  const handlePlaceOrder = async () => {
    if (totalCartCount === 0) return;

    if (orderType === 'delivery' && businessSettings?.isDeliveryAvailable === false) {
      Alert.alert('Delivery Unavailable', 'Store delivery is currently paused. Please choose Store Pickup instead.');
      return;
    }
    if (orderType === 'pickup' && businessSettings?.isPickupAvailable === false) {
      Alert.alert('Pickup Unavailable', 'Store pickup is currently paused. Please choose Delivery instead.');
      return;
    }
    if (businessSettings && businessSettings.minOrderAmount > 0 && totalCartPrice < businessSettings.minOrderAmount) {
      Alert.alert(
        'Minimum Order Required',
        `Minimum order is ${businessSettings.minOrderAmount.toLocaleString()} XAF. Please add ${(businessSettings.minOrderAmount - totalCartPrice).toLocaleString()} XAF more to checkout.`
      );
      return;
    }

    setPlacingOrder(true);

    const deliveryFee = orderType === 'pickup' ? 0 : (locationResult?.tier.fee ?? 0);
    const grandTotal = totalCartPrice + deliveryFee;

    const orderItems = cart.map((ci, idx) => ({
      id: `item-${Date.now()}-${idx}`,
      menuItemId: ci.menuItemId,
      name: ci.name,
      price: ci.price,
      quantity: ci.quantity,
      flavor: ci.flavor,
      category: ci.category,
      specialNotes: ci.specialNotes,
      servingStyle: ci.servingStyle,
      sizeOption: ci.sizeOption,
      pancakeStyle: ci.pancakeStyle,
      selectedToppings: ci.selectedToppings.length > 0 ? ci.selectedToppings : undefined,
    }));

    const deliveryAddressValue = orderType === 'pickup'
      ? 'Pickup at store (Best Cream, Centre-ville, Yaoundé)'
      : (locationResult?.displayName || deliveryAddress || 'Pickup at store (Yaoundé Centre-ville)');

    try {
      const res = await fetch(`${apiUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: orderItems,
          totalAmount: grandTotal,
          paymentMethod,
          phoneNumber,
          customerName: customerName || 'Valued Customer',
          customerEmail: userEmail,
          orderType,
          preferredTime,
          orderInstructions,
          deliveryAddress: deliveryAddressValue,
          deliveryFee,
          distanceKm: orderType === 'pickup' ? 0 : (locationResult?.distanceKm ?? 0),
          latitude: orderType === 'pickup' ? STORE_LOCATION.latitude : locationResult?.latitude,
          longitude: orderType === 'pickup' ? STORE_LOCATION.longitude : locationResult?.longitude,
        }),
      });

      const json: ApiResponse<Order> = await res.json();
      if (json.success) {
        setOrders((prev) => [json.data, ...prev]);
        clearCart();
        closeCartModal();
        setActiveTab('orders');
        setSelectedOrderForTracking(json.data);
      } else {
        throw new Error('Order submission failed');
      }
    } catch {
      const fallbackNewOrder: Order = {
        id: `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
        items: orderItems,
        totalAmount: grandTotal,
        paymentMethod,
        phoneNumber,
        customerName: customerName || 'Valued Customer',
        customerEmail: userEmail,
        orderType,
        preferredTime,
        orderInstructions,
        status: 'pending',
        createdAt: new Date().toISOString(),
        deliveryAddress: deliveryAddressValue,
        deliveryFee,
        distanceKm: orderType === 'pickup' ? 0 : (locationResult?.distanceKm ?? 0),
        latitude: orderType === 'pickup' ? STORE_LOCATION.latitude : locationResult?.latitude,
        longitude: orderType === 'pickup' ? STORE_LOCATION.longitude : locationResult?.longitude,
      };
      setOrders((prev) => [fallbackNewOrder, ...prev]);
      clearCart();
      closeCartModal();
      setActiveTab('orders');
      setSelectedOrderForTracking(fallbackNewOrder);
    } finally {
      setPlacingOrder(false);
    }
  };

  // Filter products by category and search term (only active, non-archived items unless showing unavailable)
  const filteredProducts = menuItems
    .filter((item) => {
      if (!showUnavailable && (item.isActive === false || item.isArchived === true)) return false;
      const matchesCategory =
        selectedCategory === 'all' || item.category === selectedCategory;
      const q = debouncedSearch;
      const matchesSearch =
        q.length === 0 ||
        item.name.toLowerCase().includes(q) ||
        item.flavor.toLowerCase().includes(q) ||
        (item.description && item.description.toLowerCase().includes(q)) ||
        item.category.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    })
    .sort((a, b) => {
      if (sortBy === 'price-asc') return a.price - b.price;
      if (sortBy === 'price-desc') return b.price - a.price;
      if (sortBy === 'popular') return (b.rating || 0) - (a.rating || 0);
      if (sortBy === 'new') {
        const aNum = Number(a.id);
        const bNum = Number(b.id);
        if (!isNaN(aNum) && !isNaN(bNum)) return bNum - aNum;
        return b.id.localeCompare(a.id);
      }
      return 0;
    });

  if (selectedProductForDetails) {
    return (
      <ProductDetailsScreen
        product={selectedProductForDetails}
        apiUrl={apiUrl}
        userEmail={userEmail}
        userName={userName}
        onBack={() => setSelectedProductForDetails(null)}
        onReviewSubmitted={(productId, newRating) => {
          setMenuItems((prev) =>
            prev.map((m) => (m.id === productId ? { ...m, rating: newRating } : m))
          );
          setSelectedProductForDetails((prev) =>
            prev && prev.id === productId ? { ...prev, rating: newRating } : prev
          );
        }}
        onAddToCart={(customizedItem: CustomizedOrderItem) => {
          setCart((prev) => {
            const existing = prev.find(
              (ci) =>
                ci.menuItemId === customizedItem.product.id &&
                ci.specialNotes === customizedItem.specialNotes &&
                ci.servingStyle === customizedItem.servingStyle &&
                ci.sizeOption === customizedItem.sizeOption &&
                ci.pancakeStyle === customizedItem.pancakeStyle &&
                JSON.stringify(ci.selectedToppings) === JSON.stringify(customizedItem.selectedToppings)
            );
            if (existing) {
              return prev.map((ci) =>
                ci === existing
                  ? { ...ci, quantity: ci.quantity + customizedItem.quantity }
                  : ci
              );
            }
            return [
              ...prev,
              {
                menuItemId: customizedItem.product.id,
                name: customizedItem.product.name,
                price: customizedItem.unitPrice,
                quantity: customizedItem.quantity,
                flavor: customizedItem.product.flavor,
                category: customizedItem.product.category,
                specialNotes: customizedItem.specialNotes,
                servingStyle: customizedItem.servingStyle,
                sizeOption: customizedItem.sizeOption,
                pancakeStyle: customizedItem.pancakeStyle,
                selectedToppings: customizedItem.selectedToppings,
              },
            ];
          });
          setSelectedProductForDetails(null);
          Alert.alert(
            '✨ Added to Cart!',
            `${customizedItem.quantity}x ${customizedItem.product.name} added to your order.`
          );
        }}
      />
    );
  }

  const topInset =
    Platform.OS === 'android' ? (RNStatusBar.currentHeight || 24) + 10 : 10;
  const resolvedCustomerName = (displayName || userName || 'Sweet Tooth').trim();
  const customerInitials =
    resolvedCustomerName
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'BC';
  const activeOrdersCount = orders.filter((o) =>
    ['pending', 'accepted', 'preparing', 'ready', 'out-for-delivery'].includes(o.status)
  ).length;
  const specialOffersCount = menuItems.filter(
    (m) =>
      (m.isSpecialOffer || m.category === 'special-offer') &&
      m.isActive !== false &&
      m.isArchived !== true
  ).length;

  const specialSlideProducts = useMemo(() => {
    const withImages = menuItems.filter(
      (m) => Boolean(m.imageUrl) && m.isActive !== false && m.isArchived !== true
    );
    const prioritized = [
      ...withImages.filter((m) => m.isSpecialOffer || m.category === 'special-offer' || m.category === 'combo'),
      ...withImages.filter((m) => !m.isSpecialOffer && m.category !== 'special-offer' && m.category !== 'combo'),
    ];
    return prioritized.slice(0, 5);
  }, [menuItems]);

  useEffect(() => {
    if (specialSlideProducts.length <= 1) return;
    const timer = setInterval(() => {
      setSpecialSlideIndex((prev) => (prev + 1) % specialSlideProducts.length);
    }, 3500);
    return () => clearInterval(timer);
  }, [specialSlideProducts.length]);

  useEffect(() => {
    if (specialSlideIndex >= specialSlideProducts.length && specialSlideProducts.length > 0) {
      setSpecialSlideIndex(0);
      return;
    }
    Animated.timing(specialSlideAnim, {
      toValue: -specialSlideIndex * specialBannerWidth,
      duration: 550,
      useNativeDriver: true,
    }).start();
  }, [specialSlideIndex, specialBannerWidth, specialSlideProducts.length, specialSlideAnim]);

  return (
    <SafeAreaView style={tw`flex-1 bg-pageBg`}>
      <StatusBar style="dark" />

      {/* ── Top Navigation Bar (Clean Brand Lockup + Quick Actions) ── */}
      <View
        style={[
          tw`bg-white border-b border-borderSubtle px-5 pb-3.5`,
          {
            paddingTop: topInset,
            shadowColor: '#3E2723',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.05,
            shadowRadius: 8,
            elevation: 3,
          },
        ]}
      >
        <View style={tw`flex-row items-center justify-between`}>
          {/* Brand Logo + Store Identity */}
          <TouchableOpacity
            style={tw`flex-row items-center gap-3 flex-1 mr-3`}
            onPress={() => setActiveTab('menu')}
            activeOpacity={0.85}
          >
            <View style={tw`w-10 h-10 rounded-2xl bg-butterYellowLight p-0.5 border border-butterYellow overflow-hidden shadow-sm`}>
              <Image
                source={businessSettings?.logoUrl ? { uri: businessSettings.logoUrl } : BRAND_LOGO}
                style={tw`w-full h-full rounded-xl`}
                resizeMode="cover"
              />
            </View>
            <View style={tw`flex-1`}>
              <Text style={tw`text-[15px] font-black text-chocolateBrown tracking-tight`} numberOfLines={1}>
                {businessSettings?.businessName || 'Best Cream'}
              </Text>
              <View style={tw`flex-row items-center gap-1.5 mt-0.5`}>
                <View style={tw`w-1.5 h-1.5 rounded-full bg-pistachioGreen`} />
                <Text style={tw`text-[11px] font-semibold text-chocolateBrownMuted`} numberOfLines={1}>
                  Yaoundé • {businessSettings ? `${businessSettings.openingTime}–${businessSettings.closingTime}` : '08:00–22:00'}
                </Text>
              </View>
            </View>
          </TouchableOpacity>

          {/* Header Action Controls (Cart, Notifications, Profile) */}
          <View style={tw`flex-row items-center gap-2`}>
            {/* 1. Cart Button */}
            <TouchableOpacity
              style={tw`w-10 h-10 rounded-full bg-surfaceBright items-center justify-center border border-borderSubtle relative`}
              onPress={() => setIsCartModalVisible(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="cart-outline" size={19} color={COLORS.chocolateBrown} />
              {totalCartCount > 0 && (
                <View style={tw`absolute -top-1 -right-1 bg-strawberryPink min-w-[18px] h-[18px] rounded-full items-center justify-center px-1 border border-white`}>
                  <Text style={tw`text-[10px] font-black text-white`}>{totalCartCount}</Text>
                </View>
              )}
            </TouchableOpacity>

            {/* 2. Notification Button */}
            <TouchableOpacity
              style={tw`w-10 h-10 rounded-full bg-surfaceBright items-center justify-center border border-borderSubtle relative`}
              onPress={() => {
                const activeOrders = orders.filter((o) =>
                  ['pending', 'accepted', 'preparing', 'ready', 'out-for-delivery'].includes(o.status)
                );
                const lines: string[] = [];
                activeOrders.slice(0, 3).forEach((o) => {
                  lines.push(`• Order ${o.id}: ${o.status.replace(/-/g, ' ').toUpperCase()}`);
                });
                if (specialOffersCount > 0) {
                  lines.push(`✨ ${specialOffersCount} special offer${specialOffersCount > 1 ? 's' : ''} available today!`);
                }
                if (lines.length === 0) {
                  lines.push('No active order updates right now. Browse the menu to place an order!');
                }
                Alert.alert('🔔 Notifications', lines.join('\n'));
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="notifications-outline" size={19} color={COLORS.chocolateBrown} />
              {(activeOrdersCount > 0 || specialOffersCount > 0) && (
                <View style={tw`absolute top-2 right-2.5 w-2 h-2 rounded-full bg-strawberryPink border border-white`} />
              )}
            </TouchableOpacity>

            {/* 3. Profile Avatar Button */}
            <TouchableOpacity
              style={[
                tw`w-10 h-10 rounded-full bg-strawberryPinkLight items-center justify-center border-2 overflow-hidden`,
                activeTab === 'profile' ? tw`border-chocolateBrown` : tw`border-strawberryPink`,
              ]}
              onPress={() => setActiveTab('profile')}
              activeOpacity={0.8}
            >
              {profilePicture ? (
                <Image source={{ uri: profilePicture }} style={tw`w-full h-full`} resizeMode="cover" />
              ) : (
                <Text style={tw`text-xs font-black text-chocolateBrown`}>{customerInitials}</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* ── Dedicated Welcome Banner (Full Width, Unclipped Display on Home Tab) ── */}
      {activeTab === 'menu' && (
        <View
          style={[
            tw`mx-4 mt-3 bg-white rounded-3xl px-4 py-3.5 border border-borderSubtle`,
            {
              shadowColor: '#3E2723',
              shadowOffset: { width: 0, height: 3 },
              shadowOpacity: 0.05,
              shadowRadius: 10,
              elevation: 2,
            },
          ]}
        >
          <View style={tw`flex-row items-center justify-between`}>
            <View style={tw`flex-row items-center gap-1.5 bg-butterYellowLight px-2.5 py-1 rounded-full border border-butterYellow/60`}>
              <Ionicons name="sparkles" size={11} color={COLORS.chocolateBrown} />
              <Text style={tw`text-[10px] font-black text-chocolateBrown uppercase tracking-wider`}>
                {isNewUser ? t('welcomeUser') : t('welcomeBackUser')}
              </Text>
            </View>

            {activeOrdersCount > 0 && (
              <TouchableOpacity
                style={tw`flex-row items-center gap-1.5 bg-pistachioGreenLight px-2.5 py-1 rounded-full border border-pistachioGreen/40`}
                onPress={() => setActiveTab('orders')}
                activeOpacity={0.8}
              >
                <View style={tw`w-1.5 h-1.5 rounded-full bg-pistachioGreen`} />
                <Text style={tw`text-[10px] font-black text-chocolateBrown`}>
                  {activeOrdersCount} Active
                </Text>
                <Ionicons name="chevron-forward" size={11} color={COLORS.chocolateBrown} />
              </TouchableOpacity>
            )}
          </View>

          <Text
            style={tw`text-xl font-black text-chocolateBrown tracking-tight mt-2`}
            numberOfLines={2}
          >
            {resolvedCustomerName}
          </Text>
          <Text style={tw`text-xs font-semibold text-chocolateBrownLight mt-0.5`}>
            {t('readyForTreats')}
          </Text>
        </View>
      )}

      {/* ── Prominent Location Bar (Yaoundé Store & Delivery Destination) ── */}
      <TouchableOpacity
        style={tw`flex-row items-center justify-between bg-white mx-4 mt-2.5 mb-2 px-3.5 py-2.5 rounded-2xl border border-borderSubtle shadow-sm`}
        onPress={() => setIsLocationModalVisible(true)}
        activeOpacity={0.8}
      >
        <View style={tw`flex-row items-center gap-2.5 flex-1 mr-2`}>
          <View style={tw`w-9 h-9 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
            <Ionicons name="location" size={18} color={COLORS.strawberryPink} />
          </View>
          <View style={tw`flex-1`}>
            <View style={tw`flex-row items-center gap-1.5`}>
              <Text style={tw`text-[10px] font-black text-chocolateBrownMuted uppercase tracking-wider`}>
                Delivery Destination
              </Text>
              <Text style={tw`text-[9px] bg-strawberryPinkLight text-strawberryPink font-bold px-1.5 py-0.2 rounded-md`}>
                Yaoundé
              </Text>
            </View>
            <Text style={tw`text-xs font-black text-chocolateBrown mt-0.5`} numberOfLines={1}>
              {locationResult ? locationResult.displayName : 'Tap to set location or detect GPS'}
            </Text>
            {locationResult && (
              <Text style={tw`text-[10px] font-bold text-pistachioGreen mt-0.5`}>
                {formatDistance(locationResult.distanceKm)} from Centre-ville • {locationResult.tier.fee === 0 ? 'FREE delivery' : `${formatXAF(locationResult.tier.fee)} fee`} • {locationResult.tier.estimatedMinutes}
              </Text>
            )}
          </View>
        </View>

        <View style={tw`flex-row items-center gap-1 bg-surfaceBright px-2.5 py-1.5 rounded-xl border border-borderSubtle`}>
          <Text style={tw`text-[11px] font-black text-chocolateBrown`}>
            {locationResult ? 'Change' : 'Set 📍'}
          </Text>
          <Ionicons name="chevron-down" size={12} color={COLORS.chocolateBrown} />
        </View>
      </TouchableOpacity>

      {/* ── Tab Content: Menu ── */}
      {activeTab === 'menu' && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={tw`px-5 pt-2 pb-32`}
        >
          {/* Search Bar */}
          <View style={tw`flex-row items-center bg-white rounded-2xl px-4 py-3 my-2 border border-borderSubtle shadow-md`}>
            <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center mr-3`}>
              <Ionicons name="search" size={18} color={COLORS.strawberryPink} />
            </View>
            <TextInput
              style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
              placeholder={t('searchPlaceholder')}
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                style={tw`w-7 h-7 rounded-lg bg-vanillaCream items-center justify-center ml-1`}
                activeOpacity={0.7}
              >
                <Ionicons name="close" size={14} color={COLORS.chocolateBrownMuted} />
              </TouchableOpacity>
            ) : (
              <View style={tw`px-2.5 py-1 rounded-lg bg-butterYellowLight border border-butterYellow/40 ml-1`}>
                <Text style={tw`text-[10px] font-black text-chocolateBrown`}>⌘ K</Text>
              </View>
            )}
          </View>

          {/* Sort & Availability Controls */}
          <View style={tw`flex-row items-center justify-between my-1 px-1`}>
            <TouchableOpacity
              style={tw`flex-row items-center gap-1.5 bg-white px-3.5 py-2 rounded-xl border border-borderSubtle shadow-sm`}
              onPress={() => {
                Alert.alert(
                  t('sortBy'),
                  '',
                  [
                    { text: t('sortDefault'), onPress: () => setSortBy('default') },
                    { text: t('sortPriceLowHigh'), onPress: () => setSortBy('price-asc') },
                    { text: t('sortPriceHighLow'), onPress: () => setSortBy('price-desc') },
                    { text: t('sortPopular'), onPress: () => setSortBy('popular') },
                    { text: t('sortNew'), onPress: () => setSortBy('new') },
                    { text: 'Cancel', style: 'cancel' },
                  ]
                );
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="funnel-outline" size={15} color={COLORS.strawberryPink} />
              <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                {t('sortBy')}:{' '}
                <Text style={tw`text-strawberryPink font-black`}>
                  {sortBy === 'default' ? t('sortDefault')
                    : sortBy === 'price-asc' ? t('sortPriceLowHigh')
                    : sortBy === 'price-desc' ? t('sortPriceHighLow')
                    : sortBy === 'popular' ? t('sortPopular')
                    : t('sortNew')}
                </Text>
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1 px-3 py-2 rounded-xl border border-borderSubtle bg-white shadow-sm`,
                showUnavailable && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setShowUnavailable((prev) => !prev)}
              activeOpacity={0.8}
            >
              <Ionicons
                name={showUnavailable ? 'eye-off' : 'eye'}
                size={14}
                color={showUnavailable ? COLORS.white : COLORS.chocolateBrownMuted}
              />
              <Text
                style={[
                  tw`text-[11px] font-bold`,
                  showUnavailable ? tw`text-white font-black` : tw`text-chocolateBrownMuted`,
                ]}
              >
                {showUnavailable ? t('hideUnavailable') : t('showUnavailable')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* ── Interactive Yaoundé Map Card on Main Dashboard ── */}
          <View style={tw`bg-white rounded-3xl p-4 my-2 border border-borderSubtle shadow-md`}>
            <View style={tw`flex-row justify-between items-center mb-3 px-0.5`}>
              <View style={tw`flex-row items-center gap-2.5`}>
                <View style={tw`w-9 h-9 rounded-2xl bg-strawberryPinkLight items-center justify-center border border-strawberryPink/20`}>
                  <Ionicons name="map" size={17} color={COLORS.strawberryPink} />
                </View>
                <View>
                  <Text style={tw`text-sm font-black text-chocolateBrown`}>Yaoundé Delivery Map</Text>
                  <Text style={tw`text-[11px] text-chocolateBrownMuted font-medium`}>
                    Best Cream Centre-ville ➔ Destination
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={tw`flex-row items-center gap-1 bg-strawberryPinkLight px-3 py-1.5 rounded-xl border border-strawberryPink/30`}
                onPress={() => setIsMapExpanded(!isMapExpanded)}
                activeOpacity={0.8}
              >
                <Ionicons name={isMapExpanded ? 'chevron-up' : 'chevron-down'} size={14} color={COLORS.strawberryPink} />
                <Text style={tw`text-[11px] font-black text-strawberryPink`}>
                  {isMapExpanded ? 'Hide' : 'View Map'}
                </Text>
              </TouchableOpacity>
            </View>

            {isMapExpanded && (
              <>
                {/* Dual-Point Delivery Route Header Strip */}
                <View style={tw`flex-row items-center justify-between bg-surfaceBright px-3 py-2 rounded-2xl mb-2.5 border border-borderSubtle`}>
                  <View style={tw`flex-row items-center gap-1.5`}>
                    <View style={tw`w-2.5 h-2.5 rounded-full bg-strawberryPink shadow-sm`} />
                    <Text style={tw`text-[11px] font-black text-chocolateBrown`}>🍦 Best Cream Shop</Text>
                  </View>
                  <Ionicons name="arrow-forward" size={12} color={COLORS.strawberryPink} />
                  <View style={tw`flex-row items-center gap-1.5 flex-1 justify-end ml-2`}>
                    <View style={tw`w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-sm`} />
                    <Text style={tw`text-[11px] font-black text-emerald-800`} numberOfLines={1}>
                      📍 {locationResult ? locationResult.displayName : 'Select Destination'}
                    </Text>
                  </View>
                </View>

                <YaoundeMapView
                  userLatitude={locationResult?.latitude}
                  userLongitude={locationResult?.longitude}
                  userAddress={locationResult?.displayName || 'Delivery Destination'}
                  onSelectCoordinates={handleMapSelectCoordinates}
                  height={220}
                />

                {/* Status bar under map */}
                {locationResult ? (
                  <View style={tw`flex-row justify-between items-center bg-emerald-50 mt-2.5 px-3.5 py-2.5 rounded-2xl border border-emerald-200`}>
                    <View style={tw`flex-row items-center gap-2 flex-1 mr-2`}>
                      <Text style={tw`text-base`}>{locationResult.tier.emoji}</Text>
                      <View>
                        <Text style={tw`text-xs font-black text-emerald-950`} numberOfLines={1}>
                          {locationResult.displayName}
                        </Text>
                        <Text style={tw`text-[10px] font-bold text-emerald-700`}>
                          {locationResult.tier.label} • ~{locationResult.tier.estimatedMinutes}
                        </Text>
                      </View>
                    </View>
                    <View style={tw`items-end`}>
                      <Text style={tw`text-xs font-black text-emerald-900`}>
                        {locationResult.tier.fee === 0 ? 'FREE DELIVERY' : formatXAF(locationResult.tier.fee)}
                      </Text>
                      <Text style={tw`text-[10px] font-bold text-emerald-600`}>
                        {formatDistance(locationResult.distanceKm)} away
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={tw`bg-surfaceBright rounded-xl p-2.5 mt-2 border border-borderSubtle`}>
                    <Text style={tw`text-[11px] text-chocolateBrownMuted font-medium`}>
                      💡 Tap anywhere on the map or pick a Yaoundé quarter below to see delivery route & fees:
                    </Text>
                  </View>
                )}

                {/* Quick Yaoundé Quarter Chips directly under map */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={tw`mt-2.5`}>
                  <TouchableOpacity
                    style={[
                      tw`flex-row items-center gap-1.5 bg-strawberryPinkLight border border-strawberryPink/40 px-3 py-1.5 rounded-xl mr-2`,
                      locationLoading && tw`opacity-70`,
                    ]}
                    onPress={detectGPSLocation}
                    disabled={locationLoading}
                  >
                    <Ionicons name="navigate" size={12} color={COLORS.strawberryPink} />
                    <Text style={tw`text-[10px] font-black text-strawberryPink`}>
                      {locationLoading ? 'Locating...' : 'My GPS'}
                    </Text>
                  </TouchableOpacity>

                  {Object.keys(YAOUNDE_LANDMARKS).slice(0, 6).map((quarter) => {
                    const isSel = locationResult?.displayName.toLowerCase().includes(quarter.toLowerCase());
                    return (
                      <TouchableOpacity
                        key={quarter}
                        style={[
                          tw`px-3 py-1.5 rounded-xl border border-borderSubtle bg-white mr-2 shadow-xs`,
                          isSel && tw`bg-strawberryPink border-strawberryPink shadow-sm`,
                        ]}
                        onPress={() => selectQuarter(quarter)}
                      >
                        <Text
                          style={[
                            tw`text-[10px] font-bold text-chocolateBrown`,
                            isSel && tw`text-white font-black`,
                          ]}
                        >
                          📍 {quarter}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </>
            )}
          </View>

          {/* Hero Promotional Banner (Artisanal Sweets & Today's Special with 5-Product Sliding Background) */}
          <View
            style={tw`bg-chocolateBrown rounded-3xl my-2 shadow-lg relative overflow-hidden`}
            onLayout={(e) => {
              const measuredWidth = e.nativeEvent.layout.width;
              if (measuredWidth > 0 && Math.abs(measuredWidth - specialBannerWidth) > 1) {
                setSpecialBannerWidth(measuredWidth);
              }
            }}
          >
            {/* Background Sliding Product Image Strip */}
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <Animated.View
                style={{
                  flexDirection: 'row',
                  width: specialBannerWidth * Math.max(specialSlideProducts.length, 1),
                  height: '100%',
                  transform: [{ translateX: specialSlideAnim }],
                }}
              >
                {specialSlideProducts.map((slideItem, idx) => (
                  <Image
                    key={`${slideItem.id}-${idx}`}
                    source={slideItem.imageUrl ? { uri: slideItem.imageUrl } : BRAND_LOGO}
                    style={{ width: specialBannerWidth, height: '100%' }}
                    resizeMode="cover"
                  />
                ))}
              </Animated.View>
              {/* Dark chocolate translucent scrim for crisp text legibility */}
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: 'rgba(42, 22, 17, 0.68)' },
                ]}
              />
            </View>

            {/* Foreground Card Content (Live from Featured Special Offer) */}
            {(() => {
              const featuredItem =
                specialSlideProducts[specialSlideIndex] ||
                menuItems.find((m) => (m.isSpecialOffer || m.category === 'special-offer') && m.isActive !== false && m.isArchived !== true) ||
                specialSlideProducts[0];
              const featuredOffer = featuredItem ? resolveOfferDetails(featuredItem) : null;
              return (
                <View style={tw`p-5 relative`}>
                  <View style={tw`flex-row items-center justify-between mb-2.5`}>
                    <View style={tw`flex-row items-center bg-strawberryPink px-3 py-1 rounded-full gap-1.5 shadow-sm`}>
                      <Ionicons name="sparkles" size={12} color={COLORS.white} />
                      <Text style={tw`text-[10px] font-black text-white tracking-wider uppercase`}>
                        TODAY'S SPECIAL
                      </Text>
                    </View>
                    {featuredOffer?.isOffer ? (
                      <View style={tw`bg-black/35 px-2.5 py-1 rounded-full border border-white/15`}>
                        <Text style={tw`text-[11px] font-bold text-butterYellow`}>
                          {featuredOffer.badgeText}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <Text style={tw`text-lg font-black text-white mb-1 tracking-tight`} numberOfLines={2}>
                    {featuredItem ? featuredItem.name : 'Artisanal Ice Cream & Hot Pancakes'}
                  </Text>
                  <Text style={tw`text-xs font-medium text-white/85 leading-4 mb-3.5`} numberOfLines={2}>
                    {featuredOffer?.promoSummary ||
                      'Explore today’s freshly prepared artisanal treats and live store offers.'}
                  </Text>

                  <View style={tw`flex-row items-center justify-between`}>
                    <View style={tw`flex-row items-center gap-1.5 bg-black/30 px-3 py-1.5 rounded-xl border border-white/10`}>
                      {featuredOffer && featuredOffer.originalPrice && featuredOffer.originalPrice > featuredOffer.offerPrice ? (
                        <Text style={tw`text-[10px] font-bold text-white/60 line-through`}>
                          {featuredOffer.originalPrice.toLocaleString()} XAF
                        </Text>
                      ) : null}
                      <Text style={tw`text-[11px] font-black text-white/95`}>
                        {featuredOffer
                          ? `${featuredOffer.offerPrice.toLocaleString()} XAF`
                          : '📱 MTN MoMo & Orange Money'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={tw`bg-strawberryPink px-3.5 py-1.5 rounded-xl shadow-sm`}
                      onPress={() => {
                        if (featuredItem) {
                          setSelectedProductForDetails(featuredItem);
                        } else {
                          setActiveTab('deals');
                        }
                      }}
                      activeOpacity={0.85}
                    >
                      <Text style={tw`text-xs font-black text-white`}>Order Now →</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Featured Slide Name & 5-Dot Carousel Indicator */}
                  {specialSlideProducts.length > 0 && (
                    <View style={tw`flex-row items-center justify-between mt-3 pt-2.5 border-t border-white/15`}>
                      <Text style={tw`text-[10px] font-bold text-white/80 flex-1 mr-2`} numberOfLines={1}>
                        ✨ Featured: {specialSlideProducts[specialSlideIndex]?.name}
                      </Text>
                      <View style={tw`flex-row items-center gap-1.5`}>
                        {specialSlideProducts.map((slideItem, idx) => {
                          const active = idx === specialSlideIndex;
                          return (
                            <TouchableOpacity
                              key={`dot-${slideItem.id}-${idx}`}
                              onPress={() => setSpecialSlideIndex(idx)}
                              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                              style={[
                                tw`h-1.5 rounded-full`,
                                active ? tw`w-4 bg-butterYellow` : tw`w-1.5 bg-white/45`,
                              ]}
                            />
                          );
                        })}
                      </View>
                    </View>
                  )}
                </View>
              );
            })()}
          </View>

          {/* Category Filter Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`flex-row gap-2 py-3`}
          >
            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'all' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('all')}
            >
              <MaterialCommunityIcons
                name="silverware-fork-knife"
                size={16}
                color={selectedCategory === 'all' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'all' && tw`text-white font-black`,
                ]}
              >
                {t('allTreats')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'ice-cream' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('ice-cream')}
            >
              <Ionicons
                name="ice-cream"
                size={16}
                color={selectedCategory === 'ice-cream' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'ice-cream' && tw`text-white font-black`,
                ]}
              >
                {t('iceCream')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'pancake' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('pancake')}
            >
              <MaterialCommunityIcons
                name="cake"
                size={16}
                color={selectedCategory === 'pancake' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'pancake' && tw`text-white font-black`,
                ]}
              >
                {t('pancakeCategory')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'topping' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('topping')}
            >
              <MaterialCommunityIcons
                name="cookie"
                size={16}
                color={selectedCategory === 'topping' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'topping' && tw`text-white font-black`,
                ]}
              >
                Toppings
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'drink' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('drink')}
            >
              <Ionicons
                name="cafe"
                size={16}
                color={selectedCategory === 'drink' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'drink' && tw`text-white font-black`,
                ]}
              >
                Drinks
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'special-offer' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('special-offer')}
            >
              <Ionicons
                name="sparkles"
                size={16}
                color={selectedCategory === 'special-offer' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'special-offer' && tw`text-white font-black`,
                ]}
              >
                Special Offers
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                tw`flex-row items-center gap-1.5 px-4 py-2 rounded-2xl bg-white border border-borderSubtle shadow-sm`,
                selectedCategory === 'combo' && tw`bg-strawberryPink border-strawberryPink`,
              ]}
              onPress={() => setSelectedCategory('combo')}
            >
              <Feather
                name="gift"
                size={16}
                color={selectedCategory === 'combo' ? COLORS.white : COLORS.chocolateBrown}
              />
              <Text
                style={[
                  tw`text-xs font-bold text-chocolateBrown`,
                  selectedCategory === 'combo' && tw`text-white font-black`,
                ]}
              >
                {t('combosCategory')}
              </Text>
            </TouchableOpacity>
          </ScrollView>

          {/* Today's Ice Cream Flavours Banner if published */}
          {dailyMenu && dailyMenu.availableFlavors && dailyMenu.availableFlavors.length > 0 && (
            <View style={tw`my-2 p-4 bg-white rounded-3xl border border-borderSubtle shadow-sm`}>
              <View style={tw`flex-row items-center justify-between mb-2.5`}>
                <View style={tw`flex-row items-center gap-2`}>
                  <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
                    <Text style={tw`text-base`}>🍦</Text>
                  </View>
                  <View>
                    <Text style={tw`text-xs font-black text-chocolateBrown`}>Today's Fresh Churned Flavours</Text>
                    <Text style={tw`text-[10px] text-chocolateBrownMuted font-medium`}>Handcrafted fresh every morning</Text>
                  </View>
                </View>
                <View style={tw`bg-strawberryPinkLight px-2.5 py-1 rounded-full`}>
                  <Text style={tw`text-[10px] font-black text-strawberryPink`}>{dailyMenu.availableFlavors.length} today</Text>
                </View>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={tw`flex-row gap-2`}>
                  {dailyMenu.availableFlavors.map((flv) => (
                    <View key={flv} style={tw`bg-surfaceBright px-3 py-1.5 rounded-full border border-borderSubtle shadow-xs flex-row items-center gap-1.5`}>
                      <View style={tw`w-2 h-2 rounded-full bg-pistachioGreen`} />
                      <Text style={tw`text-xs font-bold text-chocolateBrown`}>{flv}</Text>
                    </View>
                  ))}
                </View>
              </ScrollView>
            </View>
          )}

          {/* Section Heading */}
          <View style={tw`flex-row justify-between items-center my-2`}>
            <Text style={tw`text-xl font-black text-chocolateBrown`}>
              {selectedCategory === 'all'
                ? 'Fresh Today'
                : selectedCategory === 'ice-cream'
                ? 'Daily Ice Cream Flavors'
                : selectedCategory === 'pancake'
                ? 'Warm Fluffy Pancakes'
                : selectedCategory === 'topping'
                ? 'Delicious Extras & Toppings'
                : selectedCategory === 'drink'
                ? 'Chilled & Hot Drinks'
                : selectedCategory === 'special-offer'
                ? 'Special Offers & Bundles'
                : 'Special Combo Stacks'}
            </Text>
            <View style={tw`bg-surfaceBright px-2.5 py-1 rounded-full border border-borderSubtle`}>
              <Text style={tw`text-xs font-black text-chocolateBrownMuted`}>
                {filteredProducts.length} items
              </Text>
            </View>
          </View>

          {/* Products List */}
          {loading ? (
            <View style={tw`items-center py-12 gap-2`}>
              <ActivityIndicator size="large" color={COLORS.strawberryPink} />
              <Text style={tw`text-xs text-chocolateBrownMuted font-semibold`}>Loading fresh treats...</Text>
            </View>
          ) : (
            <View style={tw`flex-row flex-wrap justify-between mt-1`}>
              {filteredProducts.map((product) => {
                const offerInfo = resolveOfferDetails(product);
                const qtyInCart = cart
                  .filter((ci) => ci.menuItemId === product.id)
                  .reduce((sum, ci) => sum + ci.quantity, 0);
                return (
                  <View
                    key={product.id}
                    style={[
                      { width: CARD_WIDTH },
                      tw`bg-white rounded-3xl overflow-hidden shadow-sm border border-borderSubtle mb-3`,
                    ]}
                  >
                    {/* Image & Tags (Tappable to customize) */}
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => setSelectedProductForDetails(product)}
                      style={tw`w-full h-32 bg-surfaceBright relative`}
                    >
                      <Image
                        source={{ uri: product.imageUrl }}
                        style={tw`w-full h-full`}
                        resizeMode="cover"
                      />
                      {product.isSpecialOffer && (
                        <View style={tw`absolute top-2 left-2 bg-butterYellow px-2 py-0.5 rounded-lg shadow-xs`}>
                          <Text style={tw`text-[9px] font-black text-chocolateBrown uppercase tracking-wider`}>
                            {product.offerTag || 'Special'}
                          </Text>
                        </View>
                      )}
                      <View style={tw`absolute top-2 right-2 flex-row items-center gap-1 bg-white/95 px-1.5 py-0.5 rounded-full shadow-xs`}>
                        <Ionicons name="star" size={10} color={COLORS.butterYellow} />
                        <Text style={tw`text-[10px] font-black text-chocolateBrown`}>
                          {product.rating || '4.9'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {/* Body Details (Tight, well-spaced) */}
                    <View style={tw`p-2.5`}>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() => setSelectedProductForDetails(product)}
                      >
                        <Text style={tw`text-[13px] font-black text-chocolateBrown tracking-tight`} numberOfLines={1}>
                          {product.name}
                        </Text>
                        <Text style={tw`text-[11px] font-bold text-strawberryPink mt-0.5`} numberOfLines={1}>
                          {product.flavor}
                        </Text>
                        {product.description ? (
                          <Text style={tw`text-[10px] text-chocolateBrownMuted leading-3.5 mt-0.5`} numberOfLines={1}>
                            {product.description}
                          </Text>
                        ) : null}
                      </TouchableOpacity>

                      {/* Compact Price & Add to Cart Row */}
                      <View style={tw`flex-row items-center justify-between mt-2 pt-1.5 border-t border-borderSubtle`}>
                        <View>
                          <View style={tw`flex-row items-center gap-1`}>
                            <Text style={tw`text-xs font-black text-chocolateBrown`}>
                              {offerInfo.offerPrice.toLocaleString()} XAF
                            </Text>
                            {offerInfo.originalPrice && offerInfo.originalPrice > offerInfo.offerPrice ? (
                              <Text style={tw`text-[9px] font-bold text-chocolateBrownMuted line-through`}>
                                {offerInfo.originalPrice.toLocaleString()}
                              </Text>
                            ) : null}
                          </View>
                          <View style={tw`flex-row items-center gap-1 mt-0.5`}>
                            <View style={[tw`w-1.5 h-1.5 rounded-full`, product.inStock ? tw`bg-pistachioGreen` : tw`bg-errorRed`]} />
                            <Text
                              style={[
                                tw`text-[9px] font-bold`,
                                product.inStock ? tw`text-chocolateBrown` : tw`text-errorRed`,
                              ]}
                            >
                              {product.inStock ? 'Available' : 'Sold Out'}
                            </Text>
                          </View>
                        </View>

                        {/* Add to Cart Actions */}
                        {qtyInCart > 0 ? (
                          <View style={tw`flex-row items-center bg-surfaceBright rounded-xl border border-borderSubtle p-0.5 gap-1.5`}>
                            <TouchableOpacity
                              style={tw`w-6 h-6 rounded-lg bg-white items-center justify-center shadow-xs border border-borderSubtle`}
                              onPress={() => removeFromCartSimple(product.id)}
                            >
                              <Feather name="minus" size={11} color={COLORS.chocolateBrown} />
                            </TouchableOpacity>
                            <Text style={tw`text-xs font-black text-chocolateBrown min-w-4 text-center`}>
                              {qtyInCart}
                            </Text>
                            <TouchableOpacity
                              style={tw`w-6 h-6 rounded-lg bg-strawberryPink items-center justify-center shadow-xs`}
                              onPress={() => addToCartSimple(product.id)}
                            >
                              <Feather name="plus" size={11} color={COLORS.white} />
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <TouchableOpacity
                            style={[
                              tw`flex-row items-center gap-1 bg-strawberryPink px-2.5 py-1.5 rounded-xl shadow-xs`,
                              !product.inStock && tw`bg-borderSubtle opacity-50`,
                            ]}
                            disabled={!product.inStock}
                            onPress={() => addToCartSimple(product.id)}
                            activeOpacity={0.85}
                          >
                            <Ionicons name="cart" size={11} color={COLORS.white} />
                            <Text style={tw`text-[11px] font-black text-white`}>
                              Add
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* ── Tab Content: Orders ── */}
      {activeTab === 'orders' && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={tw`px-5 pt-3 pb-32`}
          refreshControl={
            <RefreshControl
              refreshing={refreshingOrders}
              onRefresh={handleRefreshOrders}
              tintColor={COLORS.strawberryPink}
              colors={[COLORS.strawberryPink]}
            />
          }
        >
          {/* 1. Header & Title */}
          <View style={tw`flex-row justify-between items-center mb-3`}>
            <View>
              <Text style={tw`text-2xl font-black text-chocolateBrown`}>{t('myOrders')} 🧾</Text>
              <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                {t('ordersSubtitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={handleRefreshOrders}
              style={tw`w-10 h-10 rounded-2xl bg-white items-center justify-center border border-strawberryPink/30 shadow-xs`}
              activeOpacity={0.7}
            >
              {refreshingOrders ? (
                <ActivityIndicator size="small" color={COLORS.strawberryPink} />
              ) : (
                <Ionicons name="reload-outline" size={18} color={COLORS.strawberryPink} />
              )}
            </TouchableOpacity>
          </View>

          {/* 2. Quick Stat Overview Cards (Vibrant, Eye-Catching Triad) */}
          <View style={tw`flex-row gap-2.5 mb-3.5`}>
            {/* Total Orders (Strawberry Pink) */}
            <View style={tw`flex-1 bg-white p-3 rounded-2xl border-2 border-strawberryPink/30 shadow-xs`}>
              <View style={tw`flex-row items-center justify-between mb-1.5`}>
                <View style={tw`w-7 h-7 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
                  <Text style={tw`text-xs`}>🧾</Text>
                </View>
                <View style={tw`bg-strawberryPinkLight px-1.5 py-0.2 rounded-md`}>
                  <Text style={tw`text-[9px] font-black text-strawberryPink`}>ALL</Text>
                </View>
              </View>
              <Text style={tw`text-2xl font-black text-strawberryPink`}>{orderCounts.all}</Text>
              <Text style={tw`text-[10px] font-black text-chocolateBrown uppercase tracking-wider mt-0.5`}>{t('totalPlaced')}</Text>
            </View>

            {/* In Progress (Warm Radiant Amber / Gold) */}
            <View style={tw`flex-1 bg-amber-50/90 p-3 rounded-2xl border-2 border-amber-300 shadow-xs`}>
              <View style={tw`flex-row items-center justify-between mb-1.5`}>
                <View style={tw`w-7 h-7 rounded-xl bg-amber-100 items-center justify-center`}>
                  <Text style={tw`text-xs`}>🛵</Text>
                </View>
                <View style={tw`w-2 h-2 rounded-full bg-amber-500`} />
              </View>
              <Text style={tw`text-2xl font-black text-amber-700`}>{orderCounts.active}</Text>
              <Text style={tw`text-[10px] font-black text-amber-900 uppercase tracking-wider mt-0.5`}>{t('activeOrders')}</Text>
            </View>

            {/* Completed (Fresh Emerald Celebration) */}
            <View style={tw`flex-1 bg-emerald-50/90 p-3 rounded-2xl border-2 border-emerald-300 shadow-xs`}>
              <View style={tw`flex-row items-center justify-between mb-1.5`}>
                <View style={tw`w-7 h-7 rounded-xl bg-emerald-100 items-center justify-center`}>
                  <Text style={tw`text-xs`}>🎉</Text>
                </View>
                <View style={tw`w-2 h-2 rounded-full bg-emerald-500`} />
              </View>
              <Text style={tw`text-2xl font-black text-emerald-700`}>{orderCounts.completed}</Text>
              <Text style={tw`text-[10px] font-black text-emerald-900 uppercase tracking-wider mt-0.5`}>{t('completedOrders')}</Text>
            </View>
          </View>

          {/* 3. Search Bar */}
          <View style={tw`flex-row items-center bg-white border border-borderSubtle rounded-2xl px-3.5 py-2.5 mb-3 shadow-xs`}>
            <Ionicons name="search" size={16} color={COLORS.strawberryPink} />
            <TextInput
              style={tw`flex-1 text-xs text-chocolateBrown ml-2 font-semibold`}
              placeholder={t('searchOrdersPlaceholder')}
              placeholderTextColor={COLORS.chocolateBrownMuted}
              value={orderSearchQuery}
              onChangeText={setOrderSearchQuery}
              returnKeyType="search"
            />
            {orderSearchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setOrderSearchQuery('')} style={tw`p-1`}>
                <Ionicons name="close-circle" size={16} color={COLORS.chocolateBrownMuted} />
              </TouchableOpacity>
            )}
          </View>

          {/* 4. Filter Chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={tw`gap-2 pb-3`}
          >
            {[
              { id: 'all', label: t('allTab'), count: orderCounts.all },
              { id: 'active', label: t('activeTab'), count: orderCounts.active },
              { id: 'pending', label: t('pendingTab'), count: orderCounts.pending },
              { id: 'completed', label: t('completedTab'), count: orderCounts.completed },
            ].map((tab) => {
              const active = orderFilter === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[
                    tw`flex-row items-center gap-1.5 px-3.5 py-2 rounded-2xl border`,
                    active
                      ? tw`bg-strawberryPink border-strawberryPink shadow-sm`
                      : tw`bg-white border-borderSubtle shadow-xs`,
                  ]}
                  onPress={() => setOrderFilter(tab.id as OrderFilterType)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      tw`text-xs font-black`,
                      active ? tw`text-white` : tw`text-chocolateBrown`,
                    ]}
                  >
                    {tab.label}
                  </Text>
                  <View
                    style={[
                      tw`px-1.5 py-0.2 rounded-full`,
                      active ? tw`bg-white/25` : tw`bg-strawberryPinkLight`,
                    ]}
                  >
                    <Text
                      style={[
                        tw`text-[10px] font-black`,
                        active ? tw`text-white` : tw`text-strawberryPink`,
                      ]}
                    >
                      {tab.count}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* 5. Order List or Empty State */}
          {filteredOrders.length === 0 ? (
            <View style={tw`bg-white rounded-3xl p-8 items-center justify-center border border-borderSubtle mt-2 shadow-sm`}>
              <Text style={tw`text-5xl mb-3`}>
                {orderFilter === 'completed'
                  ? '🎉'
                  : orderFilter === 'active'
                  ? '🛵'
                  : orderSearchQuery
                  ? '🔍'
                  : '🥞'}
              </Text>
              <Text style={tw`text-base font-black text-chocolateBrown text-center`}>
                {orderSearchQuery
                  ? `${language === 'fr' ? 'Aucune commande correspondant à' : 'No orders matching'} "${orderSearchQuery}"`
                  : orderFilter === 'active'
                  ? (language === 'fr' ? 'Aucune commande en cours' : 'No active orders in progress')
                  : orderFilter === 'completed'
                  ? (language === 'fr' ? 'Aucune commande livrée' : 'No completed orders yet')
                  : t('noOrdersTitle')}
              </Text>
              <Text style={tw`text-xs text-chocolateBrownMuted text-center mt-1.5 px-4 leading-4`}>
                {orderSearchQuery
                  ? (language === 'fr' ? 'Essayez de chercher par numéro de commande, parfum ou quartier.' : 'Try searching by a different order number, ice cream flavor, or destination.')
                  : t('noOrdersDesc')}
              </Text>
              <TouchableOpacity
                style={tw`flex-row items-center gap-1.5 bg-strawberryPink px-6 py-3 rounded-2xl mt-5 shadow-sm`}
                onPress={() => {
                  setOrderSearchQuery('');
                  setOrderFilter('all');
                  setActiveTab('menu');
                }}
                activeOpacity={0.85}
              >
                <Ionicons name="sparkles" size={14} color={COLORS.white} />
                <Text style={tw`text-xs font-black text-white`}>
                  {t('exploreMenu')}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            filteredOrders.map((order) => {
              const statusInfo = getOrderStatusInfo(order.status, t);
              const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);

              return (
                <View
                  key={order.id}
                  style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-md relative overflow-hidden`}
                >
                  {/* Top Status Accent Stripe */}
                  <View
                    style={[
                      tw`h-1.5 w-full absolute top-0 left-0 right-0`,
                      order.status === 'completed' || (order.status as string) === 'received'
                        ? tw`bg-emerald-500`
                        : order.status === 'out-for-delivery'
                        ? tw`bg-purple-500`
                        : order.status === 'ready'
                        ? tw`bg-blue-500`
                        : order.status === 'preparing'
                        ? tw`bg-orange-500`
                        : order.status === 'accepted' || (order.status as string) === 'approved'
                        ? tw`bg-pistachioGreen`
                        : order.status === 'cancelled' || order.status === 'rejected'
                        ? tw`bg-red-500`
                        : tw`bg-amber-400`,
                    ]}
                  />

                  {/* Card Header: ID, Date & Eye-Catching Status Badge */}
                  <View style={tw`flex-row justify-between items-start pt-1 pb-2.5 border-b border-borderSubtle`}>
                    <View style={tw`flex-row items-center gap-2`}>
                      <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center border border-strawberryPink/20`}>
                        <Text style={tw`text-sm`}>🧾</Text>
                      </View>
                      <View>
                        <Text style={tw`text-sm font-black text-chocolateBrown`}>{order.id}</Text>
                        <Text style={tw`text-[10px] font-semibold text-chocolateBrownMuted mt-0.2`}>
                          {formatOrderDate(order.createdAt, language)} • {itemCount} {language === 'fr' ? 'article(s)' : `item${itemCount > 1 ? 's' : ''}`}
                        </Text>
                      </View>
                    </View>

                    {/* Status Pill Badge */}
                    <View
                      style={[
                        tw`flex-row items-center gap-1.5 px-3 py-1 rounded-xl border`,
                        order.status === 'completed' || (order.status as string) === 'received'
                          ? tw`bg-emerald-50 border-emerald-300`
                          : order.status === 'out-for-delivery'
                          ? tw`bg-purple-50 border-purple-300`
                          : order.status === 'ready'
                          ? tw`bg-blue-50 border-blue-300`
                          : order.status === 'preparing'
                          ? tw`bg-orange-50 border-orange-300`
                          : order.status === 'accepted' || (order.status as string) === 'approved'
                          ? tw`bg-green-50 border-green-300`
                          : order.status === 'cancelled' || order.status === 'rejected'
                          ? tw`bg-red-50 border-red-300`
                          : tw`bg-amber-50 border-amber-300`,
                      ]}
                    >
                      <Ionicons name={statusInfo.icon} size={13} color={statusInfo.iconColor} />
                      <Text
                        style={[
                          tw`text-[11px] font-black`,
                          order.status === 'completed' || (order.status as string) === 'received'
                            ? tw`text-emerald-800`
                            : order.status === 'out-for-delivery'
                            ? tw`text-purple-800`
                            : order.status === 'ready'
                            ? tw`text-blue-800`
                            : order.status === 'preparing'
                            ? tw`text-orange-800`
                            : order.status === 'accepted' || (order.status as string) === 'approved'
                            ? tw`text-green-800`
                            : order.status === 'cancelled' || order.status === 'rejected'
                            ? tw`text-red-700`
                            : tw`text-amber-800`,
                        ]}
                      >
                        {statusInfo.label}
                      </Text>
                    </View>
                  </View>

                  {/* Visual 3-Stage Progress Timeline */}
                  <View style={tw`flex-row items-center justify-between bg-surfaceBright rounded-2xl px-3.5 py-2.5 mt-2.5 mb-2 border border-borderSubtle shadow-xs`}>
                    {/* Step 1: Placed */}
                    <View style={tw`flex-row items-center gap-1.5`}>
                      <View
                        style={[
                          tw`w-5 h-5 rounded-full items-center justify-center shadow-xs`,
                          statusInfo.step >= 1 ? tw`bg-strawberryPink` : tw`bg-borderSubtle`,
                        ]}
                      >
                        <Ionicons name="checkmark" size={11} color={COLORS.white} />
                      </View>
                      <Text
                        style={[
                          tw`text-[10px] font-black`,
                          statusInfo.step >= 1 ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                        ]}
                      >
                        {t('placedStep')}
                      </Text>
                    </View>

                    {/* Connector */}
                    <View
                      style={[
                        tw`flex-1 h-0.5 mx-2`,
                        statusInfo.step >= 2 ? tw`bg-amber-400` : tw`bg-borderSubtle`,
                      ]}
                    />

                    {/* Step 2: Kitchen */}
                    <View style={tw`flex-row items-center gap-1.5`}>
                      <View
                        style={[
                          tw`w-5 h-5 rounded-full items-center justify-center shadow-xs`,
                          statusInfo.step >= 2 ? tw`bg-amber-500` : tw`bg-borderSubtle`,
                        ]}
                      >
                        <Ionicons
                          name={statusInfo.step >= 2 ? 'checkmark' : 'restaurant-outline'}
                          size={11}
                          color={COLORS.white}
                        />
                      </View>
                      <Text
                        style={[
                          tw`text-[10px] font-black`,
                          statusInfo.step >= 2 ? tw`text-amber-800` : tw`text-chocolateBrownMuted`,
                        ]}
                      >
                        {t('kitchenStep')}
                      </Text>
                    </View>

                    {/* Connector */}
                    <View
                      style={[
                        tw`flex-1 h-0.5 mx-2`,
                        statusInfo.step >= 3 ? tw`bg-emerald-400` : tw`bg-borderSubtle`,
                      ]}
                    />

                    {/* Step 3: Delivered */}
                    <View style={tw`flex-row items-center gap-1.5`}>
                      <View
                        style={[
                          tw`w-5 h-5 rounded-full items-center justify-center shadow-xs`,
                          statusInfo.step >= 3 ? tw`bg-emerald-500` : tw`bg-borderSubtle`,
                        ]}
                      >
                        <Ionicons
                          name={statusInfo.step >= 3 ? 'checkmark-done' : 'bicycle-outline'}
                          size={11}
                          color={COLORS.white}
                        />
                      </View>
                      <Text
                        style={[
                          tw`text-[10px] font-black`,
                          statusInfo.step >= 3 ? tw`text-emerald-800` : tw`text-chocolateBrownMuted`,
                        ]}
                      >
                        {t('deliveredStep')}
                      </Text>
                    </View>
                  </View>

                  {/* Items List */}
                  <View style={tw`py-1.5 gap-1.5`}>
                    {order.items.map((item, idx) => {
                      const isPancake = item.category === 'pancake';
                      const isIceCream = item.category === 'ice-cream';
                      const emoji =
                        isPancake
                          ? '🥞'
                          : isIceCream
                          ? '🍦'
                          : item.category === 'drink'
                          ? '🥤'
                          : item.category === 'topping'
                          ? '🍓'
                          : item.category === 'special-offer'
                          ? '⭐'
                          : '✨';

                      return (
                        <View
                          key={idx}
                          style={tw`bg-surfaceBright px-3 py-2 rounded-2xl border border-borderSubtle`}
                        >
                          <View style={tw`flex-row items-center`}>
                            <View style={tw`w-7 h-7 rounded-lg bg-white items-center justify-center border border-borderSubtle mr-2 shadow-xs`}>
                              <Text style={tw`text-sm`}>{emoji}</Text>
                            </View>
                            <View style={tw`bg-strawberryPinkLight px-1.5 py-0.5 rounded-md mr-1.5`}>
                              <Text style={tw`text-[10px] font-black text-strawberryPink`}>
                                {item.quantity}×
                              </Text>
                            </View>
                            <View style={tw`flex-1`}>
                              <Text style={tw`text-xs font-bold text-chocolateBrown`}>{item.name}</Text>
                              {item.flavor ? (
                                <Text style={tw`text-[10px] font-bold text-strawberryPink`} numberOfLines={1}>
                                  {item.flavor}
                                </Text>
                              ) : null}
                            </View>
                            <Text style={tw`text-xs font-black text-chocolateBrown`}>
                              {(item.price * item.quantity).toLocaleString()} XAF
                            </Text>
                          </View>
                          {/* Customization tags */}
                          {(item.servingStyle || item.sizeOption || item.pancakeStyle || (item.selectedToppings && item.selectedToppings.length > 0)) && (
                            <View style={tw`ml-9 flex-row flex-wrap gap-1 mt-1`}>
                              {item.servingStyle && (
                                <View style={tw`bg-strawberryPinkLight border border-strawberryPink/30 px-2 py-0.5 rounded-md`}>
                                  <Text style={tw`text-[9px] font-bold text-strawberryPink`}>
                                    {item.servingStyle}
                                  </Text>
                                </View>
                              )}
                              {item.sizeOption && (
                                <View style={tw`bg-white px-2 py-0.5 rounded-md border border-borderSubtle`}>
                                  <Text style={tw`text-[9px] text-chocolateBrownMuted`}>
                                    {item.sizeOption}
                                  </Text>
                                </View>
                              )}
                              {item.pancakeStyle && (
                                <View style={tw`bg-butterYellowLight border border-butterYellow px-2 py-0.5 rounded-md`}>
                                  <Text style={tw`text-[9px] font-bold text-amber-900`}>
                                    {item.pancakeStyle}
                                  </Text>
                                </View>
                              )}
                              {item.selectedToppings && item.selectedToppings.map((topping, ti) => (
                                <View key={ti} style={tw`bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md`}>
                                  <Text style={tw`text-[9px] font-bold text-amber-800`}>
                                    + {topping.name}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          )}
                          {/* Special notes */}
                          {item.specialNotes && (
                            <View style={tw`ml-9 mt-1 bg-red-50 border border-red-200 px-2 py-0.5 rounded-lg`}>
                              <Text style={tw`text-[10px] font-bold text-red-700`}>
                                📝 {item.specialNotes}
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>

                  {/* Delivery Address Pill (if destination specified) */}
                  {order.deliveryAddress ? (
                    <View style={tw`flex-row items-center justify-between bg-emerald-50/80 px-3 py-2 rounded-2xl mt-1.5 border border-emerald-200`}>
                      <View style={tw`flex-row items-center gap-2 flex-1 mr-2`}>
                        <View style={tw`w-6 h-6 rounded-lg bg-emerald-100 items-center justify-center`}>
                          <Ionicons name="location-sharp" size={13} color="#059669" />
                        </View>
                        <Text style={tw`text-[11px] font-bold text-emerald-950 flex-1`} numberOfLines={1}>
                          {order.deliveryAddress}
                        </Text>
                      </View>
                      {order.distanceKm ? (
                        <View style={tw`bg-emerald-600 px-2 py-0.5 rounded-lg`}>
                          <Text style={tw`text-[10px] font-black text-white`}>
                            {order.distanceKm.toFixed(1)} km
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {/* Card Footer: Total Paid & Action Buttons */}
                  <View style={tw`border-t border-borderSubtle pt-2.5 mt-2`}>
                    <View style={tw`flex-row justify-between items-center mb-2.5`}>
                      <View style={tw`flex-row items-center gap-2`}>
                        <View
                          style={[
                            tw`px-2.5 py-1 rounded-xl border`,
                            order.paymentMethod === 'mtn-momo'
                              ? tw`bg-yellow-400/20 border-yellow-500/40`
                              : tw`bg-orange-500/20 border-orange-500/40`,
                          ]}
                        >
                          <Text
                            style={[
                              tw`text-[10px] font-black`,
                              order.paymentMethod === 'mtn-momo'
                                ? tw`text-yellow-950`
                                : tw`text-orange-950`,
                            ]}
                          >
                            {order.paymentMethod === 'mtn-momo' ? '📱 MTN MoMo' : '🟠 Orange Money'}
                          </Text>
                        </View>
                        {order.deliveryFee ? (
                          <Text style={tw`text-[10px] font-bold text-pistachioGreen`}>
                            + {formatXAF(order.deliveryFee)} delivery
                          </Text>
                        ) : null}
                      </View>

                      <View style={tw`items-end`}>
                        <Text style={tw`text-[9px] uppercase font-black text-chocolateBrownMuted`}>
                          {t('totalPaid')}
                        </Text>
                        <Text style={tw`text-base font-black text-chocolateBrown`}>
                          {order.totalAmount.toLocaleString()} XAF
                        </Text>
                      </View>
                    </View>

                    {/* Primary Action Button: Track Live Order (Vibrant Pink CTA) */}
                    <TouchableOpacity
                      style={tw`w-full flex-row items-center justify-center gap-2 bg-strawberryPink py-3 rounded-2xl shadow-sm mb-2`}
                      onPress={() => setSelectedOrderForTracking(order)}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="map" size={15} color={COLORS.white} />
                      <Text
                        style={tw`text-xs font-black text-white tracking-wide`}
                        numberOfLines={1}
                      >
                        {t('trackLive')}
                      </Text>
                    </TouchableOpacity>

                    {/* Secondary Actions: Receipt, Reorder, Delete */}
                    <View style={tw`flex-row items-center gap-2`}>
                      {/* Download Receipt Button */}
                      <TouchableOpacity
                        style={tw`flex-1 flex-row items-center justify-center gap-1.5 bg-white py-2.5 rounded-xl border border-borderSubtle shadow-xs`}
                        onPress={() => handleDownloadReceipt(order)}
                        disabled={downloadingOrderId === order.id}
                        activeOpacity={0.8}
                      >
                        {downloadingOrderId === order.id ? (
                          <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                        ) : (
                          <>
                            <Ionicons name="document-text-outline" size={14} color={COLORS.chocolateBrown} />
                            <Text
                              style={tw`text-xs font-extrabold text-chocolateBrown`}
                              numberOfLines={1}
                            >
                              {t('receiptPdf')}
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>

                      {/* Reorder Button */}
                      <TouchableOpacity
                        style={tw`flex-1 flex-row items-center justify-center gap-1.5 bg-strawberryPinkLight py-2.5 rounded-xl border border-strawberryPink/30 shadow-xs`}
                        onPress={() => handleReorder(order)}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="repeat" size={14} color={COLORS.strawberryPink} />
                        <Text
                          style={tw`text-xs font-black text-strawberryPink`}
                          numberOfLines={1}
                        >
                          {t('reorder')}
                        </Text>
                      </TouchableOpacity>

                      {/* Delete Button */}
                      <TouchableOpacity
                        style={tw`w-10 h-10 rounded-xl bg-rose-50 items-center justify-center border border-rose-200`}
                        onPress={() => deleteOrder(order.id)}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="trash-outline" size={15} color="#E11D48" />
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      {/* ── Tab Content: Deals ── */}
      {activeTab === 'deals' && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={tw`px-5 pt-3 pb-32`}
        >
          <Text style={tw`text-xl font-black text-chocolateBrown`}>Special Offers 🌟</Text>
          <Text style={tw`text-xs text-chocolateBrownLight mt-0.5 mb-4`}>
            Handcrafted sweets on promotional offers
          </Text>

          {(() => {
            const specialItems = menuItems.filter(
              (m) =>
                (m.isSpecialOffer || m.category === 'special-offer') &&
                m.isActive !== false &&
                m.isArchived !== true
            );

            if (specialItems.length === 0) {
              return (
                <View style={tw`bg-white rounded-3xl p-6 items-center border border-borderSubtle shadow-sm`}>
                  <Text style={tw`text-3xl mb-2`}>🍨</Text>
                  <Text style={tw`text-sm font-black text-chocolateBrown`}>No Special Offers Right Now</Text>
                  <Text style={tw`text-xs text-chocolateBrownMuted text-center mt-1 mb-4`}>
                    Check back soon or explore our full ice cream & pancake menu!
                  </Text>
                  <TouchableOpacity
                    style={tw`bg-strawberryPink px-4 py-2.5 rounded-xl`}
                    onPress={() => setActiveTab('menu')}
                  >
                    <Text style={tw`text-xs font-black text-white`}>Browse Full Menu</Text>
                  </TouchableOpacity>
                </View>
              );
            }

            return specialItems.map((deal, idx) => {
              const isYellow = idx % 2 === 0;
              const offer = resolveOfferDetails(deal);
              return (
                <View
                  key={deal.id}
                  style={[
                    tw`rounded-3xl mb-4 border shadow-sm overflow-hidden bg-white`,
                    isYellow ? tw`border-butterYellow` : tw`border-strawberryPink/40`,
                  ]}
                >
                  {/* Offer Image Header */}
                  {deal.imageUrl ? (
                    <TouchableOpacity
                      activeOpacity={0.9}
                      onPress={() => setSelectedProductForDetails(deal)}
                      style={tw`w-full h-40 bg-vanillaCreamDark relative`}
                    >
                      <Image source={{ uri: deal.imageUrl }} style={tw`w-full h-full`} resizeMode="cover" />
                      <View style={tw`absolute top-3 left-3 flex-row items-center gap-1.5`}>
                        <View
                          style={[
                            tw`flex-row items-center gap-1 px-2.5 py-1 rounded-xl shadow-sm`,
                            isYellow ? tw`bg-butterYellow` : tw`bg-strawberryPink`,
                          ]}
                        >
                          <Ionicons
                            name={isYellow ? 'flame' : 'gift'}
                            size={13}
                            color={isYellow ? COLORS.chocolateBrown : COLORS.white}
                          />
                          <Text
                            style={[
                              tw`text-[10px] font-black uppercase`,
                              isYellow ? tw`text-chocolateBrown` : tw`text-white`,
                            ]}
                          >
                            {offer.badgeText}
                          </Text>
                        </View>
                        {offer.savingsAmount > 0 && (
                          <View style={tw`bg-pistachioGreen px-2.5 py-1 rounded-xl shadow-sm`}>
                            <Text style={tw`text-[10px] font-black text-white`}>
                              SAVE {offer.savingsAmount.toLocaleString()} XAF
                            </Text>
                          </View>
                        )}
                      </View>
                      {deal.rating !== undefined && (
                        <View style={tw`absolute top-3 right-3 flex-row items-center gap-1 bg-white/95 px-2.5 py-1 rounded-full shadow-sm`}>
                          <Ionicons name="star" size={12} color="#F59E0B" />
                          <Text style={tw`text-xs font-black text-chocolateBrown`}>
                            {deal.rating.toFixed(1)}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                  ) : null}

                  <View
                    style={[
                      tw`p-4`,
                      isYellow ? tw`bg-butterYellowLight/50` : tw`bg-strawberryPinkLight/35`,
                    ]}
                  >
                    {!deal.imageUrl && (
                      <View style={tw`flex-row justify-between items-center mb-2`}>
                        <View
                          style={[
                            tw`flex-row items-center gap-1 px-2.5 py-1 rounded-xl`,
                            isYellow ? tw`bg-butterYellow` : tw`bg-strawberryPink`,
                          ]}
                        >
                          <Ionicons
                            name={isYellow ? 'flame' : 'gift'}
                            size={14}
                            color={isYellow ? COLORS.chocolateBrown : COLORS.white}
                          />
                          <Text
                            style={[
                              tw`text-xs font-black uppercase`,
                              isYellow ? tw`text-chocolateBrown` : tw`text-white`,
                            ]}
                          >
                            {offer.badgeText}
                          </Text>
                        </View>
                        {offer.savingsAmount > 0 && (
                          <View style={tw`bg-pistachioGreen px-2 py-0.5 rounded-lg`}>
                            <Text style={tw`text-[10px] font-black text-white`}>
                              Save {offer.savingsAmount.toLocaleString()} XAF
                            </Text>
                          </View>
                        )}
                      </View>
                    )}

                    {/* Title, Flavor & Live Offer Price */}
                    <View style={tw`flex-row items-start justify-between gap-2`}>
                      <View style={tw`flex-1`}>
                        <Text style={tw`text-lg font-black text-chocolateBrown`} numberOfLines={2}>
                          {deal.name}
                        </Text>
                        <Text style={tw`text-xs font-bold text-strawberryPink mt-0.5`}>
                          {deal.flavor}
                        </Text>
                      </View>
                      <View style={tw`items-end`}>
                        {offer.originalPrice && offer.originalPrice > offer.offerPrice ? (
                          <Text style={tw`text-xs font-bold text-chocolateBrownMuted line-through`}>
                            {offer.originalPrice.toLocaleString()} XAF
                          </Text>
                        ) : null}
                        <Text style={tw`text-base font-black text-chocolateBrown`}>
                          {offer.offerPrice.toLocaleString()} XAF
                        </Text>
                      </View>
                    </View>

                    {/* Offer Description Box (What's included & promo terms) */}
                    <View style={tw`bg-white rounded-2xl p-3 mt-3 mb-3 border border-borderSubtle`}>
                      <Text style={tw`text-[10px] font-black text-chocolateBrownMuted uppercase tracking-wider mb-1`}>
                        Offer Details
                      </Text>
                      <Text style={tw`text-xs font-medium text-chocolateBrown leading-4`}>
                        {offer.promoSummary}
                      </Text>
                      {offer.isBogo && (
                        <View style={tw`mt-2 bg-butterYellowLight px-2.5 py-1 rounded-lg self-start`}>
                          <Text style={tw`text-[10px] font-black text-chocolateBrown`}>
                            🎁 Promo applied automatically at checkout
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Action Buttons: Claim Offer vs Customize */}
                    <View style={tw`flex-row items-center gap-2`}>
                      <TouchableOpacity
                        style={[
                          tw`flex-1 flex-row items-center justify-center gap-1.5 py-2.5 rounded-xl shadow-sm`,
                          deal.inStock ? tw`bg-strawberryPink` : tw`bg-gray-300`,
                        ]}
                        disabled={!deal.inStock}
                        onPress={() => claimSpecialOffer(deal)}
                        activeOpacity={0.85}
                      >
                        <Ionicons name="cart" size={14} color={COLORS.white} />
                        <Text style={tw`text-xs font-black text-white`}>
                          {deal.inStock ? 'Claim Offer' : 'Sold Out'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={tw`flex-row items-center justify-center gap-1.5 bg-white px-3.5 py-2.5 rounded-xl border border-borderSubtle shadow-xs`}
                        onPress={() => setSelectedProductForDetails(deal)}
                        activeOpacity={0.8}
                      >
                        <Text style={tw`text-xs font-extrabold text-chocolateBrown`}>
                          Customize
                        </Text>
                        <Feather name="arrow-right" size={13} color={COLORS.chocolateBrown} />
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              );
            });
          })()}
        </ScrollView>
      )}

      {/* ── Tab Content: Profile ── */}
      {activeTab === 'profile' && (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={tw`px-5 pt-3 pb-32`}
        >
          {/* 🌟 Profile Card Header with Gelato Hero Glow */}
          <View style={tw`bg-white rounded-3xl p-6 items-center mb-4 border border-borderSubtle shadow-sm`}>
            {/* Profile Avatar & Live Upload Button */}
            <TouchableOpacity
              onPress={pickProfilePicture}
              activeOpacity={0.8}
              disabled={uploadingAvatar}
              style={tw`relative`}
            >
              <View style={tw`w-28 h-28 rounded-full bg-strawberryPinkLight items-center justify-center border-4 border-white shadow-md overflow-hidden`}>
                {uploadingAvatar ? (
                  <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                ) : profilePicture ? (
                  <Image source={{ uri: profilePicture }} style={tw`w-full h-full`} resizeMode="cover" />
                ) : (
                  <Ionicons name="person" size={54} color={COLORS.strawberryPink} />
                )}
              </View>
              <View style={tw`absolute bottom-0 right-0 w-9 h-9 rounded-full bg-strawberryPink items-center justify-center border-2 border-white shadow-md`}>
                <Ionicons name="camera" size={17} color={COLORS.white} />
              </View>
            </TouchableOpacity>

            <Text style={tw`text-2xl font-black text-chocolateBrown mt-4 text-center`}>{displayName}</Text>
            <Text style={tw`text-xs font-semibold text-chocolateBrownMuted mt-0.5 text-center`}>{userEmail}</Text>

            {/* Badges / Membership Tier */}
            <View style={tw`flex-row items-center gap-2 mt-3`}>
              <View style={tw`flex-row items-center gap-1.5 bg-butterYellowLight px-3 py-1 rounded-full border border-butterYellow/40 shadow-xs`}>
                <Ionicons name="sparkles" size={12} color={COLORS.chocolateBrown} />
                <Text style={tw`text-xs font-black text-chocolateBrown`}>
                  {t('verifiedSweetTooth')}
                </Text>
              </View>
              <View style={tw`bg-strawberryPinkLight px-3 py-1 rounded-full border border-strawberryPink/20`}>
                <Text style={tw`text-xs font-black text-strawberryPink`}>VIP Member</Text>
              </View>
            </View>

            {/* Edit / Cancel Profile Button */}
            <TouchableOpacity
              style={tw`mt-4 flex-row items-center gap-2 bg-vanillaCream px-5 py-2.5 rounded-2xl border border-vanillaCreamDark shadow-xs`}
              onPress={() => setIsEditingProfile(!isEditingProfile)}
              activeOpacity={0.8}
            >
              <Ionicons
                name={isEditingProfile ? 'close-circle-outline' : 'create-outline'}
                size={16}
                color={COLORS.chocolateBrown}
              />
              <Text style={tw`text-xs font-black text-chocolateBrown`}>
                {isEditingProfile ? 'Close Editor' : 'Edit Personal Info'}
              </Text>
            </TouchableOpacity>

            {/* Inline Profile Editing Form */}
            {isEditingProfile && (
              <View style={tw`w-full mt-4 gap-3 pt-3 border-t border-borderSubtle`}>
                {/* Full Name Input */}
                <View>
                  <Text style={tw`text-[11px] font-black text-chocolateBrown mb-1 ml-1`}>FULL NAME</Text>
                  <View style={tw`flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3.5 py-2.5`}>
                    <Ionicons name="person-outline" size={16} color={COLORS.chocolateBrownMuted} style={tw`mr-2.5`} />
                    <TextInput
                      style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                      value={editName}
                      onChangeText={setEditName}
                      placeholder="Your Full Name"
                      placeholderTextColor={COLORS.chocolateBrownMuted}
                    />
                  </View>
                </View>

                {/* Email Address */}
                <View>
                  <Text style={tw`text-[11px] font-black text-chocolateBrown mb-1 ml-1`}>EMAIL ADDRESS</Text>
                  <View style={tw`flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3.5 py-2.5`}>
                    <Ionicons name="mail-outline" size={16} color={COLORS.chocolateBrownMuted} style={tw`mr-2.5`} />
                    <TextInput
                      style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                      value={editEmail}
                      onChangeText={setEditEmail}
                      placeholder="your@email.com"
                      placeholderTextColor={COLORS.chocolateBrownMuted}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                </View>

                {/* Phone Number */}
                <View>
                  <Text style={tw`text-[11px] font-black text-chocolateBrown mb-1 ml-1`}>PHONE NUMBER (MOMO / ORANGE)</Text>
                  <View style={tw`flex-row items-center bg-vanillaCream rounded-2xl border border-vanillaCreamDark px-3.5 py-2.5`}>
                    <Ionicons name="call-outline" size={16} color={COLORS.chocolateBrownMuted} style={tw`mr-2.5`} />
                    <TextInput
                      style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                      value={editPhone}
                      onChangeText={setEditPhone}
                      placeholder="+237 6XX XXX XXX"
                      placeholderTextColor={COLORS.chocolateBrownMuted}
                      keyboardType="phone-pad"
                    />
                  </View>
                </View>

                {/* Save Button */}
                <TouchableOpacity
                  style={[
                    tw`w-full bg-strawberryPink py-3.5 rounded-2xl flex-row items-center justify-center gap-2 mt-2 shadow-sm`,
                    savingProfile && tw`opacity-70`,
                  ]}
                  onPress={saveProfile}
                  disabled={savingProfile}
                  activeOpacity={0.85}
                >
                  {savingProfile ? (
                    <ActivityIndicator size="small" color={COLORS.white} />
                  ) : (
                    <>
                      <Ionicons name="checkmark-circle" size={18} color={COLORS.white} />
                      <Text style={tw`text-xs font-black text-white`}>Save Profile Changes</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* 📊 Customer Stats Card */}
          <View style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-sm`}>
            <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-3 px-1`}>
              TREAT ACTIVITY & STATS
            </Text>
            <View style={tw`flex-row items-center justify-between`}>
              <TouchableOpacity
                style={tw`flex-1 bg-surfaceBright p-3 rounded-2xl items-center border border-borderSubtle mr-2`}
                onPress={() => setActiveTab('orders')}
                activeOpacity={0.8}
              >
                <View style={tw`w-8 h-8 rounded-full bg-strawberryPinkLight items-center justify-center mb-1.5`}>
                  <Ionicons name="receipt" size={15} color={COLORS.strawberryPink} />
                </View>
                <Text style={tw`text-lg font-black text-chocolateBrown`}>{orders.length}</Text>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Total Orders</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={tw`flex-1 bg-surfaceBright p-3 rounded-2xl items-center border border-borderSubtle mr-2`}
                onPress={() => setActiveTab('orders')}
                activeOpacity={0.8}
              >
                <View style={tw`w-8 h-8 rounded-full bg-emerald-100 items-center justify-center mb-1.5`}>
                  <Ionicons name="checkmark-done" size={15} color="#059669" />
                </View>
                <Text style={tw`text-lg font-black text-emerald-800`}>{orderCounts.completed}</Text>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Delivered</Text>
              </TouchableOpacity>

              <View style={tw`flex-1 bg-surfaceBright p-3 rounded-2xl items-center border border-borderSubtle`}>
                <View style={tw`w-8 h-8 rounded-full bg-butterYellowLight items-center justify-center mb-1.5`}>
                  <Ionicons name="star" size={15} color={COLORS.chocolateBrown} />
                </View>
                <Text style={tw`text-lg font-black text-chocolateBrown`}>150</Text>
                <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>Gelato Points</Text>
              </View>
            </View>
          </View>

          {/* 📍 Default Delivery Location Card */}
          <View style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-sm`}>
            <View style={tw`flex-row justify-between items-center mb-2.5`}>
              <View style={tw`flex-row items-center gap-2`}>
                <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
                  <Ionicons name="location" size={16} color={COLORS.strawberryPink} />
                </View>
                <View>
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>Delivery Destination</Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>Yaoundé, Cameroon</Text>
                </View>
              </View>
              <TouchableOpacity
                style={tw`bg-surfaceBright px-3 py-1.5 rounded-xl border border-borderSubtle`}
                onPress={() => setIsLocationModalVisible(true)}
                activeOpacity={0.8}
              >
                <Text style={tw`text-[10px] font-black text-strawberryPink`}>Update</Text>
              </TouchableOpacity>
            </View>
            <View style={tw`bg-surfaceBright p-3 rounded-2xl border border-borderSubtle`}>
              <Text style={tw`text-xs font-bold text-chocolateBrown`} numberOfLines={2}>
                {deliveryAddress || locationResult?.displayName || 'Centre-ville, Yaoundé (Auto-detected)'}
              </Text>
            </View>
          </View>

          {/* 💳 Payment Methods & Preferences Card */}
          <View style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-sm`}>
            <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-3 px-1`}>
              PAYMENT & PREFERENCES
            </Text>
            <View style={tw`gap-2.5`}>
              <View style={tw`flex-row items-center justify-between p-3 rounded-2xl bg-surfaceBright border border-borderSubtle`}>
                <View style={tw`flex-row items-center gap-3`}>
                  <View style={tw`w-8 h-8 rounded-xl bg-yellow-400/20 items-center justify-center`}>
                    <Text style={tw`text-sm`}>📱</Text>
                  </View>
                  <View>
                    <Text style={tw`text-xs font-black text-chocolateBrown`}>MTN Mobile Money</Text>
                    <Text style={tw`text-[10px] text-chocolateBrownMuted`}>{editPhone || '+237 670 123 456'}</Text>
                  </View>
                </View>
                <View style={tw`bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-300`}>
                  <Text style={tw`text-[9px] font-black text-emerald-800`}>ACTIVE</Text>
                </View>
              </View>

              <View style={tw`flex-row items-center justify-between p-3 rounded-2xl bg-surfaceBright border border-borderSubtle`}>
                <View style={tw`flex-row items-center gap-3`}>
                  <View style={tw`w-8 h-8 rounded-xl bg-orange-500/20 items-center justify-center`}>
                    <Text style={tw`text-sm`}>🟠</Text>
                  </View>
                  <View>
                    <Text style={tw`text-xs font-black text-chocolateBrown`}>Orange Money</Text>
                    <Text style={tw`text-[10px] text-chocolateBrownMuted`}>Direct Checkout Ready</Text>
                  </View>
                </View>
                <View style={tw`bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-300`}>
                  <Text style={tw`text-[9px] font-black text-emerald-800`}>READY</Text>
                </View>
              </View>
            </View>
          </View>

          {/* 🌐 Language Switcher Setting Card */}
          <View style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-sm`}>
            <View style={tw`flex-row justify-between items-center`}>
              <View style={tw`flex-row items-center gap-2.5`}>
                <View style={tw`w-8 h-8 rounded-xl bg-strawberryPinkLight items-center justify-center`}>
                  <Ionicons name="language" size={16} color={COLORS.strawberryPink} />
                </View>
                <Text style={tw`text-sm font-extrabold text-chocolateBrown`}>
                  {t('languageSetting')}
                </Text>
              </View>
              <LanguageSelector />
            </View>
          </View>

          {/* 🏪 Best Cream Store Information Card */}
          {businessSettings && (
            <View style={tw`bg-white rounded-3xl p-4 mb-4 border border-borderSubtle shadow-sm`}>
              <View style={tw`flex-row items-center gap-3 mb-3 pb-3 border-b border-borderSubtle`}>
                {businessSettings.logoUrl ? (
                  <Image source={{ uri: businessSettings.logoUrl }} style={tw`w-12 h-12 rounded-2xl`} resizeMode="cover" />
                ) : (
                  <View style={tw`w-12 h-12 rounded-2xl bg-strawberryPinkLight items-center justify-center`}>
                    <Text style={tw`text-2xl`}>🍦</Text>
                  </View>
                )}
                <View style={tw`flex-1`}>
                  <Text style={tw`text-sm font-black text-chocolateBrown`}>{businessSettings.businessName}</Text>
                  {businessSettings.tagline && (
                    <Text style={tw`text-[10px] text-chocolateBrownMuted`} numberOfLines={1}>{businessSettings.tagline}</Text>
                  )}
                </View>
              </View>

              <View style={tw`gap-2.5`}>
                <View style={tw`flex-row items-center gap-2.5`}>
                  <Ionicons name="location-outline" size={15} color={COLORS.chocolateBrownMuted} />
                  <Text style={tw`text-xs text-chocolateBrown flex-1`} numberOfLines={1}>{businessSettings.address}</Text>
                </View>

                <View style={tw`flex-row items-center gap-2.5`}>
                  <Ionicons name="time-outline" size={15} color={COLORS.chocolateBrownMuted} />
                  <Text style={tw`text-xs text-chocolateBrown`}>
                    {businessSettings.openingTime} – {businessSettings.closingTime} ({businessSettings.operatingDays.join(', ')})
                  </Text>
                </View>

                <View style={tw`flex-row items-center gap-2.5`}>
                  <Ionicons name="call-outline" size={15} color={COLORS.chocolateBrownMuted} />
                  <Text style={tw`text-xs text-chocolateBrown`}>{businessSettings.phone}</Text>
                </View>

                <View style={tw`flex-row items-center gap-2.5`}>
                  <Ionicons name="mail-outline" size={15} color={COLORS.chocolateBrownMuted} />
                  <Text style={tw`text-xs text-chocolateBrown`}>{businessSettings.email}</Text>
                </View>
              </View>

              <View style={tw`flex-row gap-2 mt-3 pt-3 border-t border-borderSubtle`}>
                <View style={[tw`flex-1 py-2 px-2 rounded-2xl items-center`, businessSettings.isDeliveryAvailable ? tw`bg-pistachioGreen/15 border border-pistachioGreen/30` : tw`bg-gray-100`]}>
                  <Text style={[tw`text-[10px] font-black`, businessSettings.isDeliveryAvailable ? tw`text-green-800` : tw`text-gray-500`]}>
                    {businessSettings.isDeliveryAvailable ? '🛵 Delivery Open' : 'Delivery Closed'}
                  </Text>
                </View>
                <View style={[tw`flex-1 py-2 px-2 rounded-2xl items-center`, businessSettings.isPickupAvailable ? tw`bg-blue-50 border border-blue-200` : tw`bg-gray-100`]}>
                  <Text style={[tw`text-[10px] font-black`, businessSettings.isPickupAvailable ? tw`text-blue-800` : tw`text-gray-500`]}>
                    {businessSettings.isPickupAvailable ? '🏬 Store Pickup' : 'No Pickup'}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* 🚪 Account Actions Card */}
          <View style={tw`bg-white rounded-3xl p-4 border border-borderSubtle shadow-sm`}>
            <Text style={tw`text-xs font-black text-chocolateBrown uppercase tracking-wider mb-2 px-1`}>
              {t('accountActions')}
            </Text>
            <TouchableOpacity
              style={tw`flex-row items-center justify-between p-3 rounded-2xl bg-red-50/60 border border-red-100`}
              onPress={onLogout}
              activeOpacity={0.8}
            >
              <View style={tw`flex-row items-center gap-2.5`}>
                <View style={tw`w-8 h-8 rounded-xl bg-red-100 items-center justify-center`}>
                  <Ionicons name="log-out-outline" size={18} color={COLORS.errorRed} />
                </View>
                <View>
                  <Text style={tw`text-xs font-black text-errorRed`}>{t('logOut')}</Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>Sign out of your Best Cream account</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={16} color={COLORS.errorRed} />
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}

      {/* ── Floating Cart Checkout Bar (When Cart Has Items) ── */}
      {totalCartCount > 0 && activeTab === 'menu' && (
        <View
          style={[
            tw`absolute left-4 right-4 bg-chocolateBrown rounded-2xl p-3 flex-row items-center justify-between`,
            {
              bottom: 88,
              shadowColor: '#3E2723',
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.2,
              shadowRadius: 14,
              elevation: 10,
            },
          ]}
        >
          <View style={tw`flex-row items-center gap-3 ml-1`}>
            <View style={tw`w-10 h-10 rounded-xl bg-strawberryPink items-center justify-center shadow-sm`}>
              <Ionicons name="cart" size={19} color={COLORS.white} />
            </View>
            <View>
              <Text style={tw`text-[11px] font-bold text-white/70 uppercase tracking-wider`}>
                {totalCartCount} {t('itemsInCart')}
              </Text>
              <Text style={tw`text-sm font-black text-white`}>
                {totalCartPrice.toLocaleString()} XAF
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={tw`flex-row items-center gap-1.5 bg-strawberryPink px-4 py-2.5 rounded-xl shadow-sm`}
            onPress={() => setIsCartModalVisible(true)}
            activeOpacity={0.85}
          >
            <Text style={tw`text-xs font-black text-white`}>{t('viewCartAndPay')}</Text>
            <Ionicons name="chevron-forward" size={14} color={COLORS.white} />
          </TouchableOpacity>
        </View>
      )}

      {/* ── Floating Bottom Navigation Dock ── */}
      <View
        style={[
          tw`absolute bottom-3 left-4 right-4 bg-white rounded-3xl border border-borderSubtle px-2 py-2 flex-row items-center justify-between`,
          {
            shadowColor: '#3E2723',
            shadowOffset: { width: 0, height: 6 },
            shadowOpacity: 0.1,
            shadowRadius: 16,
            elevation: 10,
          },
        ]}
      >
        {(
          [
            {
              key: 'menu',
              label: t('menuNav'),
              activeIcon: 'ice-cream',
              inactiveIcon: 'ice-cream-outline',
              badgeCount: 0,
              showDot: false,
            },
            {
              key: 'orders',
              label: t('ordersNav'),
              activeIcon: 'receipt',
              inactiveIcon: 'receipt-outline',
              badgeCount: activeOrdersCount,
              showDot: false,
            },
            {
              key: 'deals',
              label: t('dealsNav'),
              activeIcon: 'pricetag',
              inactiveIcon: 'pricetag-outline',
              badgeCount: 0,
              showDot: specialOffersCount > 0,
            },
            {
              key: 'profile',
              label: t('profileNav'),
              activeIcon: 'person',
              inactiveIcon: 'person-outline',
              badgeCount: 0,
              showDot: false,
            },
          ] as const
        ).map((item) => {
          const isActive = activeTab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[
                tw`flex-1 items-center justify-center py-1.5 rounded-2xl relative`,
                isActive && tw`bg-strawberryPinkLight`,
              ]}
              onPress={() => setActiveTab(item.key)}
              activeOpacity={0.75}
            >
              <View style={tw`relative`}>
                <Ionicons
                  name={isActive ? item.activeIcon : item.inactiveIcon}
                  size={20}
                  color={isActive ? COLORS.strawberryPink : COLORS.chocolateBrownMuted}
                />
                {item.badgeCount > 0 && (
                  <View style={tw`absolute -top-1.5 -right-2.5 bg-strawberryPink min-w-[16px] h-[16px] rounded-full items-center justify-center px-1 border border-white`}>
                    <Text style={tw`text-[9px] font-black text-white`}>{item.badgeCount}</Text>
                  </View>
                )}
                {item.showDot && item.badgeCount === 0 && (
                  <View style={tw`absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-butterYellow border border-white`} />
                )}
              </View>
              <Text
                style={[
                  tw`text-[10px] font-bold text-chocolateBrownMuted mt-0.5`,
                  isActive && tw`text-strawberryPink font-black`,
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ── Cart & Payment Modal (MTN MoMo & Orange Money) ── */}
      <Modal
        visible={isCartModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsCartModalVisible(false)}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl max-h-4/5 pb-8`}>
            {/* Modal Header */}
            <View style={tw`flex-row justify-between items-center px-5 py-4 border-b border-borderSubtle`}>
              <View>
                <Text style={tw`text-lg font-black text-chocolateBrown`}>Your Order Cart 🛒</Text>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  Pay with MTN MoMo or Orange Money
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsCartModalVisible(false)}
                style={tw`w-9 h-9 rounded-full bg-surfaceBright items-center justify-center border border-borderSubtle`}
              >
                <Ionicons name="close" size={20} color={COLORS.chocolateBrown} />
              </TouchableOpacity>
            </View>

            {/* Cart Items List */}
            <ScrollView style={tw`px-5 pt-3`}>
              {cart.length === 0 ? (
                <View style={tw`items-center py-10`}>
                  <Text style={tw`text-4xl mb-2`}>🍨</Text>
                  <Text style={tw`text-base font-black text-chocolateBrown`}>Your cart is empty</Text>
                  <Text style={tw`text-xs text-chocolateBrownMuted mt-1`}>
                    Add delicious ice cream scoops or pancakes!
                  </Text>
                </View>
              ) : (
                cart.map((ci, idx) => (
                  <View key={idx} style={tw`flex-row items-center py-3 border-b border-borderSubtle`}>
                    <View style={tw`flex-1`}>
                      <Text style={tw`text-sm font-black text-chocolateBrown`}>{ci.name}</Text>
                      {ci.flavor && (
                        <Text style={tw`text-xs text-chocolateBrownLight mt-0.5`}>
                          {ci.flavor}
                        </Text>
                      )}
                      {/* Customization tags */}
                      {ci.servingStyle && (
                        <Text style={tw`text-[10px] font-bold text-strawberryPink`}>
                          {ci.servingStyle}
                        </Text>
                      )}
                      {ci.sizeOption && (
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                          {ci.sizeOption}
                        </Text>
                      )}
                      {ci.pancakeStyle && (
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                          {ci.pancakeStyle}
                        </Text>
                      )}
                      {ci.selectedToppings.length > 0 && (
                        <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                          + {ci.selectedToppings.map((t) => t.name).join(', ')}
                        </Text>
                      )}
                      {ci.specialNotes && (
                        <Text style={tw`text-[10px] font-bold text-strawberryPink mt-0.5`}>
                          📝 {ci.specialNotes}
                        </Text>
                      )}
                      <Text style={tw`text-xs font-bold text-chocolateBrown mt-1`}>
                        {ci.price.toLocaleString()} XAF each
                      </Text>
                    </View>
                    <View style={tw`flex-row items-center bg-surfaceBright rounded-xl border border-borderSubtle p-1 gap-2`}>
                      <TouchableOpacity
                        style={tw`w-6 h-6 rounded-lg bg-white items-center justify-center shadow-xs border border-borderSubtle`}
                        onPress={() => removeFromCartByIndex(idx)}
                      >
                        <Feather name="minus" size={12} color={COLORS.chocolateBrown} />
                      </TouchableOpacity>
                      <Text style={tw`text-xs font-black text-chocolateBrown min-w-4 text-center`}>
                        {ci.quantity}
                      </Text>
                      <TouchableOpacity
                        style={tw`w-6 h-6 rounded-lg bg-strawberryPink items-center justify-center shadow-xs`}
                        onPress={() =>
                          setCart((prev) =>
                            prev.map((c, i) =>
                              i === idx ? { ...c, quantity: c.quantity + 1 } : c
                            )
                          )
                        }
                      >
                        <Feather name="plus" size={12} color={COLORS.white} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}

              {/* Customer Details Section */}
              {totalCartCount > 0 && (
                <View style={tw`mt-4 pb-6`}>
                  {/* Customer Name */}
                  <View style={tw`mb-3.5`}>
                    <Text style={tw`text-xs font-bold text-chocolateBrown mb-1.5`}>
                      {t('customerName')}
                    </Text>
                    <View style={tw`flex-row items-center bg-surfaceBright rounded-2xl border border-borderSubtle px-3 py-2.5`}>
                      <Ionicons name="person-outline" size={16} color={COLORS.chocolateBrown} style={tw`mr-2`} />
                      <TextInput
                        style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                        value={customerName}
                        onChangeText={setCustomerName}
                        placeholder={t('customerNamePlaceholder')}
                        placeholderTextColor={COLORS.chocolateBrownMuted}
                      />
                    </View>
                  </View>

                  {/* Phone Number */}
                  <View style={tw`mb-3.5`}>
                    <Text style={tw`text-xs font-bold text-chocolateBrown mb-1.5`}>
                      {t('phoneNumberLabel')}
                    </Text>
                    <View style={tw`flex-row items-center bg-surfaceBright rounded-2xl border border-borderSubtle px-3 py-2.5`}>
                      <Ionicons name="call-outline" size={16} color={COLORS.chocolateBrown} style={tw`mr-2`} />
                      <TextInput
                        style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                        value={phoneNumber}
                        onChangeText={setPhoneNumber}
                        keyboardType="phone-pad"
                        placeholder="+237 6XX XXX XXX"
                        placeholderTextColor={COLORS.chocolateBrownMuted}
                      />
                    </View>
                  </View>

                  {/* Order Type: Delivery / Pickup */}
                  <View style={tw`mb-3.5`}>
                    <Text style={tw`text-xs font-bold text-chocolateBrown mb-1.5`}>
                      {t('orderType')}
                    </Text>
                    <View style={tw`flex-row gap-2`}>
                      <TouchableOpacity
                        style={[
                          tw`flex-1 flex-row items-center justify-center gap-1.5 py-2.5 rounded-2xl border-2`,
                          orderType === 'delivery'
                            ? tw`bg-strawberryPinkLight border-strawberryPink`
                            : tw`bg-surfaceBright border-borderSubtle`,
                          businessSettings?.isDeliveryAvailable === false && tw`opacity-50`,
                        ]}
                        disabled={businessSettings?.isDeliveryAvailable === false}
                        onPress={() => setOrderType('delivery')}
                        activeOpacity={0.8}
                      >
                        <Text style={{ fontSize: 18 }}>🛵</Text>
                        <Text style={[
                          tw`text-xs font-bold`,
                          orderType === 'delivery' ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                        ]}>
                          {t('orderTypeDelivery')}{businessSettings?.isDeliveryAvailable === false ? ' (Off)' : ''}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          tw`flex-1 flex-row items-center justify-center gap-1.5 py-2.5 rounded-2xl border-2`,
                          orderType === 'pickup'
                            ? tw`bg-strawberryPinkLight border-strawberryPink`
                            : tw`bg-surfaceBright border-borderSubtle`,
                          businessSettings?.isPickupAvailable === false && tw`opacity-50`,
                        ]}
                        disabled={businessSettings?.isPickupAvailable === false}
                        onPress={() => setOrderType('pickup')}
                        activeOpacity={0.8}
                      >
                        <Text style={{ fontSize: 18 }}>🏪</Text>
                        <Text style={[
                          tw`text-xs font-bold`,
                          orderType === 'pickup' ? tw`text-strawberryPink` : tw`text-chocolateBrownMuted`,
                        ]}>
                          {t('orderTypePickup')}{businessSettings?.isPickupAvailable === false ? ' (Off)' : ''}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Delivery Location (only shown for delivery) */}
                  {orderType === 'delivery' && (
                    <>
                      <View style={tw`mb-3.5`}>
                        <View style={tw`flex-row justify-between items-center mb-1.5`}>
                          <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                            Delivery Destination 📍
                          </Text>
                          <Text style={tw`text-[10px] font-bold text-chocolateBrownMuted`}>
                            Shop: Centre-ville, Yaoundé
                          </Text>
                        </View>

                        <TouchableOpacity
                          style={[
                            tw`flex-row items-center justify-center gap-2 bg-strawberryPinkLight border border-strawberryPink/40 rounded-2xl py-2.5 px-3 mb-2`,
                            locationLoading && tw`opacity-70`,
                          ]}
                          onPress={detectGPSLocation}
                          disabled={locationLoading}
                          activeOpacity={0.8}
                        >
                          {locationLoading ? (
                            <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                          ) : (
                            <Ionicons name="navigate-circle" size={18} color={COLORS.strawberryPink} />
                          )}
                          <Text style={tw`text-xs font-black text-strawberryPink`}>
                            {locationLoading ? 'Detecting Location...' : 'Use My Current GPS Location'}
                          </Text>
                        </TouchableOpacity>

                        <View style={tw`flex-row items-center bg-surfaceBright rounded-2xl border border-borderSubtle px-3 py-1.5`}>
                          <Ionicons name="location-outline" size={16} color={COLORS.chocolateBrown} style={tw`mr-2`} />
                          <TextInput
                            style={tw`flex-1 text-sm font-semibold text-chocolateBrown py-1`}
                            value={deliveryAddress}
                            onChangeText={(txt) => {
                              setDeliveryAddress(txt);
                              if (locationResult) setLocationResult(null);
                            }}
                            placeholder="e.g. Bastos, Omnisports, Biyem-Assi..."
                            placeholderTextColor={COLORS.chocolateBrownMuted}
                          />
                          <TouchableOpacity
                            style={tw`bg-chocolateBrown px-3 py-1.5 rounded-xl ml-1`}
                            onPress={geocodeManualAddress}
                            disabled={locationLoading}
                            activeOpacity={0.8}
                          >
                            <Text style={tw`text-xs font-bold text-white`}>Check</Text>
                          </TouchableOpacity>
                        </View>

                        {locationResult ? (
                          <View style={tw`mt-2.5 bg-pistachioGreenLight border border-pistachioGreen rounded-2xl p-3`}>
                            <View style={tw`flex-row items-center justify-between mb-1`}>
                              <View style={tw`flex-row items-center gap-1.5 flex-1 mr-2`}>
                                <Text style={tw`text-base`}>{locationResult.tier.emoji}</Text>
                                <Text style={tw`text-xs font-black text-chocolateBrown`} numberOfLines={1}>
                                  {locationResult.tier.label}
                                </Text>
                              </View>
                              <View style={tw`bg-white px-2 py-0.5 rounded-full border border-pistachioGreen/50`}>
                                <Text style={tw`text-[10px] font-black text-chocolateBrown`}>
                                  {formatDistance(locationResult.distanceKm)} from shop
                                </Text>
                              </View>
                            </View>

                            <Text style={tw`text-xs text-chocolateBrownLight`} numberOfLines={2}>
                              📍 {locationResult.displayName}
                            </Text>

                            <View style={tw`flex-row justify-between items-center mt-2 pt-2 border-t border-pistachioGreen/30`}>
                              <Text style={tw`text-xs text-chocolateBrownMuted`}>
                                ⏱️ Est. arrival: <Text style={tw`font-bold text-chocolateBrown`}>{locationResult.tier.estimatedMinutes}</Text>
                              </Text>
                              <Text style={tw`text-xs font-black text-chocolateBrown`}>
                                Fee: {locationResult.tier.fee === 0 ? 'FREE' : formatXAF(locationResult.tier.fee)}
                              </Text>
                            </View>

                            {locationResult.latitude && locationResult.longitude && (
                              <View style={tw`mt-2.5 rounded-xl overflow-hidden`}>
                                <YaoundeMapView
                                  userLatitude={locationResult.latitude}
                                  userLongitude={locationResult.longitude}
                                  userAddress={locationResult.displayName}
                                  height={130}
                                />
                              </View>
                            )}
                          </View>
                        ) : (
                          <Text style={tw`text-[11px] text-chocolateBrownMuted mt-1 ml-1`}>
                            💡 Tap GPS or enter a quarter in Yaoundé to compute distance & delivery fee.
                          </Text>
                        )}
                      </View>
                    </>
                  )}

                  {/* Pickup Info (only shown for pickup) */}
                  {orderType === 'pickup' && (
                    <View style={tw`bg-butterYellowLight border border-butterYellow rounded-2xl p-3 mb-3`}>
                      <View style={tw`flex-row items-center gap-2 mb-1`}>
                        <Ionicons name="storefront" size={16} color={COLORS.chocolateBrown} />
                        <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                          Pickup at Best Cream, Centre-ville, Yaoundé
                        </Text>
                      </View>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                        No delivery fee. Your order will be ready for collection at the shop.
                      </Text>
                    </View>
                  )}

                  {/* Preferred Time */}
                  <View style={tw`mb-3.5`}>
                    <Text style={tw`text-xs font-bold text-chocolateBrown mb-1.5`}>
                      {t('preferredTime')}
                    </Text>
                    <View style={tw`flex-row items-center bg-surfaceBright rounded-2xl border border-borderSubtle px-3 py-2.5`}>
                      <Text style={{ fontSize: 16, marginRight: 8 }}>⏰</Text>
                      <TextInput
                        style={tw`flex-1 text-sm font-semibold text-chocolateBrown`}
                        value={preferredTime}
                        onChangeText={setPreferredTime}
                        placeholder={t('preferredTimePlaceholder')}
                        placeholderTextColor={COLORS.chocolateBrownMuted}
                      />
                    </View>
                  </View>

                  {/* Additional Instructions */}
                  <View style={tw`mb-3.5`}>
                    <Text style={tw`text-xs font-bold text-chocolateBrown mb-1.5`}>
                      {t('orderInstructions')}
                    </Text>
                    <View style={tw`bg-surfaceBright rounded-2xl border border-borderSubtle`}>
                      <TextInput
                        style={tw`text-sm font-medium text-chocolateBrown p-3`}
                        value={orderInstructions}
                        onChangeText={setOrderInstructions}
                        placeholder={t('orderInstructionsPlaceholder')}
                        placeholderTextColor={COLORS.chocolateBrownMuted}
                        multiline
                        numberOfLines={3}
                      />
                    </View>
                  </View>
                </View>
              )}

              {/* Payment Section */}
              {totalCartCount > 0 && (
                <View style={tw`mt-4 pb-6`}>
                  <Text style={tw`text-sm font-extrabold text-chocolateBrown mb-2.5`}>
                    Select Payment Method
                  </Text>

                  {/* Payment Choices */}
                  <View style={tw`flex-row gap-2.5 mb-3.5`}>
                    <TouchableOpacity
                      style={[
                        tw`flex-1 border-2 border-borderSubtle rounded-2xl p-3 items-center bg-surfaceBright relative`,
                        paymentMethod === 'mtn-momo' && tw`border-strawberryPink bg-strawberryPinkLight`,
                      ]}
                      onPress={() => setPaymentMethod('mtn-momo')}
                    >
                      <Text style={tw`text-2xl mb-1`}>📱</Text>
                      <Text style={tw`text-xs font-bold text-chocolateBrown`}>MTN MoMo</Text>
                      {paymentMethod === 'mtn-momo' && (
                        <View style={tw`absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-strawberryPink items-center justify-center`}>
                          <Ionicons name="checkmark" size={10} color={COLORS.white} />
                        </View>
                      )}
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[
                        tw`flex-1 border-2 border-borderSubtle rounded-2xl p-3 items-center bg-surfaceBright relative`,
                        paymentMethod === 'orange-money' && tw`border-strawberryPink bg-strawberryPinkLight`,
                      ]}
                      onPress={() => setPaymentMethod('orange-money')}
                    >
                      <Text style={tw`text-2xl mb-1`}>🟠</Text>
                      <Text style={tw`text-xs font-bold text-chocolateBrown`}>Orange Money</Text>
                      {paymentMethod === 'orange-money' && (
                        <View style={tw`absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-strawberryPink items-center justify-center`}>
                          <Ionicons name="checkmark" size={10} color={COLORS.white} />
                        </View>
                      )}
                    </TouchableOpacity>
                  </View>

                    {/* Summary */}
                    <View style={tw`bg-surfaceBright rounded-2xl p-3.5 mb-4 gap-1.5 border border-borderSubtle`}>
                      <View style={tw`flex-row justify-between`}>
                        <Text style={tw`text-xs text-chocolateBrownMuted`}>Subtotal</Text>
                        <Text style={tw`text-xs font-bold text-chocolateBrown`}>
                          {totalCartPrice.toLocaleString()} XAF
                        </Text>
                      </View>
                      <View style={tw`flex-row justify-between items-center`}>
                        <View style={tw`flex-row items-center gap-1`}>
                          <Text style={tw`text-xs text-chocolateBrownMuted`}>
                            {orderType === 'delivery' ? 'Delivery' : 'Pickup'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            tw`text-xs font-bold`,
                            cartDeliveryFee === 0 ? tw`text-pistachioGreen` : tw`text-chocolateBrown`,
                          ]}
                        >
                          {cartDeliveryFee === 0 ? 'FREE' : formatXAF(cartDeliveryFee)}
                        </Text>
                      </View>
                      <View style={tw`flex-row justify-between border-t border-borderSubtle pt-2 mt-1`}>
                        <Text style={tw`text-sm font-black text-chocolateBrown`}>Total Amount</Text>
                        <View style={tw`items-end`}>
                          <Text style={tw`text-base font-black text-chocolateBrown`}>
                            {(totalCartPrice + cartDeliveryFee).toLocaleString()} XAF
                          </Text>
                          {cartDeliveryFee > 0 && (
                            <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                              incl. {formatXAF(cartDeliveryFee)} delivery
                            </Text>
                          )}
                        </View>
                      </View>
                    </View>

                    {/* Action Button */}
                    <TouchableOpacity
                      style={[
                        tw`w-full bg-strawberryPink py-4 rounded-2xl flex-row items-center justify-center gap-1.5 shadow-md`,
                        placingOrder && tw`opacity-70`,
                      ]}
                      disabled={placingOrder}
                      onPress={handlePlaceOrder}
                      activeOpacity={0.85}
                    >
                      {placingOrder ? (
                        <ActivityIndicator size="small" color={COLORS.chocolateBrown} />
                      ) : (
                        <>
                          <Text style={tw`text-sm font-black text-chocolateBrown`}>
                            Pay {(totalCartPrice + cartDeliveryFee).toLocaleString()} XAF via {paymentMethod === 'mtn-momo' ? 'MTN MoMo' : 'Orange Money'}
                          </Text>
                          <Ionicons name="lock-closed" size={16} color={COLORS.chocolateBrown} />
                        </>
                      )}
                    </TouchableOpacity>
                    <Text style={tw`text-xs text-chocolateBrownMuted text-center mt-2`}>
                      Upon payment, your order will show 'Pending' until approved by the admin.
                    </Text>
                  </View>
                )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── Prominent Location Selector Modal (Accessible Directly from Dashboard) ── */}
      <Modal
        visible={isLocationModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsLocationModalVisible(false)}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl max-h-4/5 pb-8 px-5 pt-4`}>
            {/* Modal Header */}
            <View style={tw`flex-row justify-between items-center pb-3 border-b border-borderSubtle`}>
              <View>
                <Text style={tw`text-lg font-black text-chocolateBrown`}>Set Delivery Destination 📍</Text>
                <Text style={tw`text-xs text-chocolateBrownMuted mt-0.5`}>
                  Store: Best Cream, Centre-ville, Yaoundé
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsLocationModalVisible(false)}
                style={tw`w-9 h-9 rounded-full bg-surfaceBright items-center justify-center border border-borderSubtle`}
              >
                <Ionicons name="close" size={20} color={COLORS.chocolateBrown} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={tw`pt-4`}>
              {/* 1. GPS Button */}
              <TouchableOpacity
                style={[
                  tw`flex-row items-center justify-center gap-2.5 bg-strawberryPinkLight border-2 border-strawberryPink/50 rounded-2xl py-3 px-4 mb-4 shadow-sm`,
                  locationLoading && tw`opacity-70`,
                ]}
                onPress={detectGPSLocation}
                disabled={locationLoading}
                activeOpacity={0.8}
              >
                {locationLoading ? (
                  <ActivityIndicator size="small" color={COLORS.strawberryPink} />
                ) : (
                  <Ionicons name="navigate-circle" size={22} color={COLORS.strawberryPink} />
                )}
                <View style={tw`items-start`}>
                  <Text style={tw`text-sm font-black text-strawberryPink`}>
                    {locationLoading ? 'Detecting GPS Coordinates...' : 'Use Current GPS Location'}
                  </Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted`}>
                    Auto-measures exact distance from Yaoundé store
                  </Text>
                </View>
              </TouchableOpacity>

              {/* 2. Manual Address / Quarter Input */}
              <Text style={tw`text-xs font-black text-chocolateBrown mb-1.5`}>
                Or Type Your Quarter in Yaoundé:
              </Text>
              <View style={tw`flex-row items-center bg-surfaceBright rounded-2xl border border-borderSubtle px-3 py-1.5 mb-3`}>
                <Ionicons name="search" size={16} color={COLORS.chocolateBrownMuted} style={tw`mr-2`} />
                <TextInput
                  style={tw`flex-1 text-sm font-semibold text-chocolateBrown py-1.5`}
                  value={deliveryAddress}
                  onChangeText={(txt) => {
                    setDeliveryAddress(txt);
                    if (locationResult) setLocationResult(null);
                  }}
                  placeholder="e.g. Bastos, Omnisports, Biyem-Assi, Mvan..."
                  placeholderTextColor={COLORS.chocolateBrownMuted}
                />
                <TouchableOpacity
                  style={tw`bg-chocolateBrown px-3.5 py-2 rounded-xl ml-1`}
                  onPress={geocodeManualAddress}
                  disabled={locationLoading}
                  activeOpacity={0.8}
                >
                  <Text style={tw`text-xs font-bold text-white`}>Calculate</Text>
                </TouchableOpacity>
              </View>

              {/* 3. Popular Yaoundé Quarters Quick Chips */}
              <Text style={tw`text-xs font-bold text-chocolateBrownMuted mb-2`}>
                Quick Select Popular Quarters:
              </Text>
              <View style={tw`flex-row flex-wrap gap-2 mb-4`}>
                {Object.keys(YAOUNDE_LANDMARKS).map((quarter) => {
                  const isSelected =
                    deliveryAddress.toLowerCase().includes(quarter.toLowerCase()) ||
                    (locationResult && locationResult.displayName.toLowerCase().includes(quarter.toLowerCase()));
                  return (
                    <TouchableOpacity
                      key={quarter}
                      style={[
                        tw`px-3 py-2 rounded-xl border border-borderSubtle bg-surfaceBright`,
                        isSelected && tw`bg-strawberryPink border-strawberryPink`,
                      ]}
                      onPress={() => selectQuarter(quarter)}
                      activeOpacity={0.7}
                    >
                      <Text
                        style={[
                          tw`text-xs font-bold text-chocolateBrown`,
                          isSelected && tw`text-white font-black`,
                        ]}
                      >
                        📍 {quarter}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* ── Interactive Map of Yaoundé ── */}
              <View style={tw`mb-4`}>
                <View style={tw`flex-row justify-between items-center mb-1.5`}>
                  <Text style={tw`text-xs font-black text-chocolateBrown`}>
                    🗺️ Yaoundé Delivery Map
                  </Text>
                  <Text style={tw`text-[10px] text-chocolateBrownMuted font-bold`}>
                    Tap on map to pick location
                  </Text>
                </View>
                <YaoundeMapView
                  userLatitude={locationResult?.latitude}
                  userLongitude={locationResult?.longitude}
                  userAddress={locationResult?.displayName || 'Delivery Destination'}
                  onSelectCoordinates={handleMapSelectCoordinates}
                  height={210}
                />
              </View>

              {/* 4. Result Preview Card */}
              {locationResult && (
                <View style={tw`bg-pistachioGreenLight border border-pistachioGreen rounded-2xl p-4 mb-4 shadow-sm`}>
                  <View style={tw`flex-row items-center justify-between mb-1.5`}>
                    <View style={tw`flex-row items-center gap-1.5 flex-1 mr-2`}>
                      <Text style={tw`text-xl`}>{locationResult.tier.emoji}</Text>
                      <Text style={tw`text-sm font-black text-chocolateBrown`} numberOfLines={1}>
                        {locationResult.tier.label}
                      </Text>
                    </View>
                    <View style={tw`bg-white px-2.5 py-1 rounded-full border border-pistachioGreen`}>
                      <Text style={tw`text-xs font-black text-chocolateBrown`}>
                        {formatDistance(locationResult.distanceKm)} from shop
                      </Text>
                    </View>
                  </View>

                  <Text style={tw`text-xs text-chocolateBrownLight mb-2.5`} numberOfLines={2}>
                    📍 {locationResult.displayName}
                  </Text>

                  <View style={tw`flex-row justify-between items-center pt-2.5 border-t border-pistachioGreen/30`}>
                    <View>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted`}>Est. Delivery Time</Text>
                      <Text style={tw`text-xs font-black text-chocolateBrown`}>
                        ⏱️ {locationResult.tier.estimatedMinutes}
                      </Text>
                    </View>
                    <View style={tw`items-end`}>
                      <Text style={tw`text-[10px] text-chocolateBrownMuted`}>Delivery Fee</Text>
                      <Text style={tw`text-xs font-black text-chocolateBrown`}>
                        {locationResult.tier.fee === 0
                          ? 'FREE'
                          : formatXAF(locationResult.tier.fee)}
                      </Text>
                    </View>
                  </View>
                </View>
              )}

              {/* 5. Done / Confirm Button */}
              <TouchableOpacity
                style={tw`w-full bg-strawberryPink py-3.5 rounded-2xl items-center justify-center mt-1 mb-6 shadow-md`}
                onPress={() => setIsLocationModalVisible(false)}
                activeOpacity={0.85}
              >
                <Text style={tw`text-sm font-black text-chocolateBrown`}>
                  {locationResult ? 'Confirm Delivery Location ✅' : 'Done'}
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── Customer Live Order Tracking & Receipt Modal ── */}
      <OrderTrackingModal
        order={selectedOrderForTracking}
        visible={!!selectedOrderForTracking}
        onClose={() => setSelectedOrderForTracking(null)}
      />
    </SafeAreaView>
  );
}
