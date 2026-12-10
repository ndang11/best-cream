import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { server, loadCatalogStore } from './index.js';
import { resolveOfferDetails } from '@best-cream/shared';

let baseUrl = '';

test.before(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

test('GET /api/health returns healthy status', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const json: any = await res.json();
  assert.equal(json.success, true);
  assert.equal(json.data.status, 'Server is running smoothly');
});

test('Auth & RolesGuard block unauthenticated and spoofed x-user-role headers', async () => {
  // Unauthenticated POST /api/menu -> 403
  const noAuthRes = await fetch(`${baseUrl}/api/menu`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test Gelato', category: 'ice-cream', flavor: 'Mint', price: 2000 }),
  });
  assert.equal(noAuthRes.status, 403);

  // Spoofed x-user-role header -> 403
  const spoofRes = await fetch(`${baseUrl}/api/menu`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-user-role': 'admin',
    },
    body: JSON.stringify({ name: 'Test Gelato', category: 'ice-cream', flavor: 'Mint', price: 2000 }),
  });
  assert.equal(spoofRes.status, 403);

  // Valid admin Bearer token -> 200
  const adminRes = await fetch(`${baseUrl}/api/menu`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({ name: 'Test Gelato', category: 'ice-cream', flavor: 'Mint', price: 2000 }),
  });
  assert.equal(adminRes.status, 200);
  const created: any = await adminRes.json();
  assert.equal(created.success, true);
  assert.equal(created.data.name, 'Test Gelato');

  // Unauthenticated GET /api/users -> 403; admin -> 200
  const unauthUsersRes = await fetch(`${baseUrl}/api/users`);
  assert.equal(unauthUsersRes.status, 403);
  const adminUsersRes = await fetch(`${baseUrl}/api/users`, {
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
  assert.equal(adminUsersRes.status, 200);

  // Unauthenticated GET /api/orders (without customerEmail) -> 403
  const unauthOrdersRes = await fetch(`${baseUrl}/api/orders`);
  assert.equal(unauthOrdersRes.status, 403);

  // Unauthenticated PATCH /api/menu/:id -> 403
  const unauthPatchMenuRes = await fetch(`${baseUrl}/api/menu/${created.data.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inStock: false }),
  });
  assert.equal(unauthPatchMenuRes.status, 403);

  // Cleanup created item
  const delRes = await fetch(`${baseUrl}/api/menu/${created.data.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
  assert.equal(delRes.status, 200);
});

test('POST /api/auth/login rejects empty password on demo user fallback', async () => {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'customer@bestcream.com', password: '' }),
  });
  assert.equal(res.status, 401);
});

test('Orders: customerEmail scoping, status guard, and active-order delete protection', async () => {
  const createRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Alice Test',
      customerEmail: 'alice@example.com',
      phoneNumber: '+237670000001',
      paymentMethod: 'mtn-momo',
      totalAmount: 3000,
      items: [{ id: 'i1', menuItemId: '1', name: 'Vanilla Bean Bliss', price: 3000, quantity: 1 }],
    }),
  });
  assert.equal(createRes.status, 200);
  const createdJson: any = await createRes.json();
  const orderId = createdJson.data.id;

  // Alice sees her order; Bob does not
  const aliceOrders: any = await (await fetch(`${baseUrl}/api/orders?customerEmail=alice@example.com`)).json();
  assert.ok(aliceOrders.data.some((o: any) => o.id === orderId));

  const bobOrders: any = await (await fetch(`${baseUrl}/api/orders?customerEmail=bob@example.com`)).json();
  assert.equal(bobOrders.data.some((o: any) => o.id === orderId), false);

  // Customer cannot update status
  const custPatch = await fetch(`${baseUrl}/api/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'accepted' }),
  });
  assert.equal(custPatch.status, 403);

  // Staff can update status to accepted
  const staffPatch = await fetch(`${baseUrl}/api/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-staff-session-token',
    },
    body: JSON.stringify({ status: 'accepted' }),
  });
  assert.equal(staffPatch.status, 200);

  // Customer cannot delete active (accepted) order
  const custDel = await fetch(`${baseUrl}/api/orders/${orderId}`, { method: 'DELETE' });
  assert.equal(custDel.status, 403);

  // Admin can delete order
  const adminDel = await fetch(`${baseUrl}/api/orders/${orderId}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
  assert.equal(adminDel.status, 200);
});

test('Reviews & Favorites: submit, list, delete with admin guard, and toggle favorites', async () => {
  const revRes = await fetch(`${baseUrl}/api/products/1/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userName: 'Tester', rating: 4, comment: 'Creamy and delicious!' }),
  });
  assert.equal(revRes.status, 200);
  const revJson: any = await revRes.json();
  assert.equal(revJson.success, true);
  const revId = revJson.data.id;

  const allRevs: any = await (await fetch(`${baseUrl}/api/reviews`)).json();
  assert.ok(allRevs.data.some((r: any) => r.id === revId));

  // Non-admin cannot delete review
  const unauthDel = await fetch(`${baseUrl}/api/reviews/${revId}`, { method: 'DELETE' });
  assert.equal(unauthDel.status, 403);

  const adminDel = await fetch(`${baseUrl}/api/reviews/${revId}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
  assert.equal(adminDel.status, 200);

  // Favorites toggle & fetch
  const favToggle: any = await (
    await fetch(`${baseUrl}/api/favorites/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userEmail: 'favtest@example.com', productId: '1' }),
    })
  ).json();
  assert.equal(favToggle.isFavorite, true);

  const favList: any = await (await fetch(`${baseUrl}/api/favorites?userEmail=favtest@example.com`)).json();
  assert.ok(favList.data.includes('1'));
});

test('Toppings toggle (sales) & Daily Menu publish (admin)', async () => {
  const createToppingRes = await fetch(`${baseUrl}/api/admin/toppings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({
      id: 'choco-drizzle',
      name: 'Warm Belgian Chocolate Ganache',
      tag: 'Hot liquid cocoa drizzle',
      emoji: '🍫',
      price: 500,
    }),
  });
  assert.equal(createToppingRes.status, 200);

  const toggleRes = await fetch(`${baseUrl}/api/toppings/choco-drizzle/toggle`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer bestcream-sales-session-token' },
  });
  assert.equal(toggleRes.status, 200);

  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const dmRes = await fetch(`${baseUrl}/api/admin/daily-menu`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({
      date: today,
      title: 'Today Test Menu',
      notes: 'Fresh churned batch at 9am',
      isPublished: true,
      items: [],
      availableFlavors: ['  Vanilla Bean ', 'vanilla bean', 'Matcha Cream', ''],
    }),
  });
  assert.equal(dmRes.status, 200);
  const dmJson: any = await dmRes.json();
  assert.deepEqual(dmJson.data.availableFlavors, ['Vanilla Bean', 'Matcha Cream']);

  const pubRes: any = await (await fetch(`${baseUrl}/api/menu/daily?date=${today}`)).json();
  assert.equal(pubRes.success, true);
  assert.equal(pubRes.data.menu.title, 'Today Test Menu');
  assert.deepEqual(pubRes.data.menu.availableFlavors, ['Vanilla Bean', 'Matcha Cream']);

  const putDmRes = await fetch(`${baseUrl}/api/admin/daily-menu/${dmJson.data.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({
      availableFlavors: ['Matcha Cream', 'Salted Caramel'],
    }),
  });
  assert.equal(putDmRes.status, 200);
  const putDmJson: any = await putDmRes.json();
  assert.deepEqual(putDmJson.data.availableFlavors, ['Matcha Cream', 'Salted Caramel']);

  // Cleanup daily menu
  const delDmRes = await fetch(`${baseUrl}/api/admin/daily-menu/${dmJson.data.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
  assert.equal(delDmRes.status, 200);

  const afterDelRes: any = await (await fetch(`${baseUrl}/api/menu/daily?date=${today}`)).json();
  assert.equal(afterDelRes.success, true);
  assert.equal(afterDelRes.data, null);
});

test('GET /api/profile returns formatted or saved user name instead of generic Valued Customer', async () => {
  const emailRes: any = await (await fetch(`${baseUrl}/api/profile?email=john.doe@example.com`)).json();
  assert.equal(emailRes.success, true);
  assert.equal(emailRes.data.name, 'John Doe');

  const putRes: any = await (
    await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'john.doe@example.com', name: 'John M. Doe' }),
    })
  ).json();
  assert.equal(putRes.success, true);

  const fetchedAgain: any = await (await fetch(`${baseUrl}/api/profile?email=john.doe@example.com`)).json();
  assert.equal(fetchedAgain.data.name, 'John M. Doe');
});

test('Special Offers: Admin can create/edit offer and resolveOfferDetails computes discount from fields or description', async () => {
  const createOfferRes = await fetch(`${baseUrl}/api/menu`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({
      name: 'Weekend Sundae Offer',
      category: 'special-offer',
      flavor: 'Vanilla + Chocolate + Pancakes',
      description: '20% off weekend family bundle',
      price: 4000,
      originalPrice: 5000,
      discountPercent: 20,
      isSpecialOffer: true,
      offerTag: '20% OFF Combo',
    }),
  });
  assert.equal(createOfferRes.status, 200);
  const created: any = await createOfferRes.json();
  const offer = resolveOfferDetails(created.data);
  assert.equal(offer.isOffer, true);
  assert.equal(offer.originalPrice, 5000);
  assert.equal(offer.offerPrice, 4000);
  assert.equal(offer.discountPercent, 20);
  assert.equal(offer.savingsAmount, 1000);

  // Description-based discount when originalPrice is not explicitly set
  const descOffer = resolveOfferDetails({
    id: 'desc-1',
    name: 'Description Promo',
    category: 'special-offer',
    flavor: 'Strawberry',
    description: 'Enjoy 25% off this weekend treat!',
    price: 4000,
    inStock: true,
    isSpecialOffer: true,
  });
  assert.equal(descOffer.discountPercent, 25);
  assert.equal(descOffer.offerPrice, 3000);
  assert.equal(descOffer.savingsAmount, 1000);

  await fetch(`${baseUrl}/api/menu/${created.data.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
});

test('End-to-end Customer-to-Admin flow: Menu -> Order -> Notifications -> Analytics -> Payments -> Customers -> Status -> Cleanup', async () => {
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer bestcream-admin-session-token',
  };

  // 1. Admin creates product
  const menuRes: any = await (
    await fetch(`${baseUrl}/api/menu`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: 'E2E Mango Sorbet',
        category: 'ice-cream',
        flavor: 'Fresh Cameroon Mango',
        price: 2500,
      }),
    })
  ).json();
  assert.equal(menuRes.success, true);

  // 2. Empty order items rejected with 400
  const emptyOrderRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: [], totalAmount: 0 }),
  });
  assert.equal(emptyOrderRes.status, 400);

  // 3. Customer places order
  const placeRes: any = await (
    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'E2E Buyer',
        customerEmail: 'e2e.buyer@example.com',
        phoneNumber: '+237670999888',
        paymentMethod: 'orange-money',
        totalAmount: 3500,
        deliveryFee: 1000,
        orderType: 'delivery',
        deliveryAddress: 'Bastos, Yaoundé',
        items: [{ id: 'it-1', menuItemId: menuRes.data.id, name: 'E2E Mango Sorbet', price: 2500, quantity: 1, category: 'ice-cream' }],
      }),
    })
  ).json();
  assert.equal(placeRes.success, true);
  const orderId = placeRes.data.id;

  // 4. Admin receives order, notification, analytics, payment & customer record
  const [adminOrders, adminNotifs, adminAnalytics, adminPayments, adminCustomers]: any[] = await Promise.all([
    fetch(`${baseUrl}/api/orders`, { headers: adminHeaders }).then((r) => r.json()),
    fetch(`${baseUrl}/api/admin/notifications`, { headers: adminHeaders }).then((r) => r.json()),
    fetch(`${baseUrl}/api/admin/analytics?period=daily&days=7`, { headers: adminHeaders }).then((r) => r.json()),
    fetch(`${baseUrl}/api/admin/payments`, { headers: adminHeaders }).then((r) => r.json()),
    fetch(`${baseUrl}/api/admin/customers`, { headers: adminHeaders }).then((r) => r.json()),
  ]);

  assert.ok(adminOrders.data.some((o: any) => o.id === orderId));
  assert.ok(adminNotifs.data.notifications.some((n: any) => n.orderId === orderId));
  assert.ok(adminAnalytics.data.statistics.totalOrders >= 1);
  assert.ok(adminPayments.data.some((p: any) => p.orderId === orderId));
  assert.ok(adminCustomers.data.some((c: any) => c.email === 'e2e.buyer@example.com'));

  // 5. Staff/Admin progresses order to completed
  for (const status of ['accepted', 'preparing', 'ready', 'out-for-delivery', 'completed']) {
    const stRes = await fetch(`${baseUrl}/api/orders/${orderId}/status`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status }),
    });
    assert.equal(stRes.status, 200);
  }

  // 6. Customer sees updated completed status
  const custOrders: any = await (await fetch(`${baseUrl}/api/orders?customerEmail=e2e.buyer@example.com`)).json();
  const tracked = custOrders.data.find((o: any) => o.id === orderId);
  assert.equal(tracked?.status, 'completed');

  // Cleanup
  await fetch(`${baseUrl}/api/orders/${orderId}`, { method: 'DELETE', headers: adminHeaders });
  await fetch(`${baseUrl}/api/menu/${menuRes.data.id}`, { method: 'DELETE', headers: adminHeaders });
});

test('Added products and daily menus persist to local store file across reload', async () => {
  const tmpStore = path.join(os.tmpdir(), `best-cream-test-store-${Date.now()}.json`);
  process.env.BEST_CREAM_STORE_PATH = tmpStore;
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer bestcream-admin-session-token',
  };

  try {
    const createProdRes: any = await (
      await fetch(`${baseUrl}/api/menu`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          name: 'Persistent Matcha Tub',
          category: 'ice-cream',
          flavor: 'Matcha Cream',
          price: 3000,
          inStock: false,
        }),
      })
    ).json();
    assert.equal(createProdRes.success, true);
    assert.equal(createProdRes.data.inStock, false);

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const createDmRes: any = await (
      await fetch(`${baseUrl}/api/admin/daily-menu`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          date: today,
          title: 'Persisted Daily Special',
          isPublished: true,
          availableFlavors: ['Matcha Cream', 'Roasted Almond'],
          items: [{ menuItemId: createProdRes.data.id, isAvailable: true, dailyPrice: 2800 }],
        }),
      })
    ).json();
    assert.equal(createDmRes.success, true);

    assert.equal(fs.existsSync(tmpStore), true);
    const savedOnDisk = JSON.parse(fs.readFileSync(tmpStore, 'utf8'));
    assert.ok(savedOnDisk.menuItems.some((m: any) => m.id === createProdRes.data.id));
    assert.ok(savedOnDisk.dailyMenus.some((d: any) => d.id === createDmRes.data.id));

    // Reload store from disk and verify endpoints serve persisted records
    loadCatalogStore();
    const menuAfterReload: any = await (await fetch(`${baseUrl}/api/menu`)).json();
    assert.ok(menuAfterReload.data.some((m: any) => m.id === createProdRes.data.id));

    const dailyAfterReload: any = await (await fetch(`${baseUrl}/api/menu/daily?date=${today}`)).json();
    assert.equal(dailyAfterReload.data.menu.title, 'Persisted Daily Special');
    assert.deepEqual(dailyAfterReload.data.menu.availableFlavors, ['Matcha Cream', 'Roasted Almond']);

    // Cleanup persisted records
    await fetch(`${baseUrl}/api/admin/daily-menu/${createDmRes.data.id}`, { method: 'DELETE', headers: adminHeaders });
    await fetch(`${baseUrl}/api/menu/${createProdRes.data.id}`, { method: 'DELETE', headers: adminHeaders });
  } finally {
    delete process.env.BEST_CREAM_STORE_PATH;
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
  }
});

