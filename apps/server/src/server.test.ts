import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { server } from './index.js';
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

  const today = new Date().toISOString().slice(0, 10);
  const dmRes = await fetch(`${baseUrl}/api/admin/daily-menu`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer bestcream-admin-session-token',
    },
    body: JSON.stringify({
      date: today,
      title: 'Today Test Menu',
      isPublished: true,
      items: [],
      availableFlavors: ['Vanilla Bean'],
    }),
  });
  assert.equal(dmRes.status, 200);
  const dmJson: any = await dmRes.json();

  const pubRes: any = await (await fetch(`${baseUrl}/api/menu/daily`)).json();
  assert.equal(pubRes.success, true);
  assert.equal(pubRes.data.menu.title, 'Today Test Menu');

  // Cleanup daily menu
  await fetch(`${baseUrl}/api/admin/daily-menu/${dmJson.data.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer bestcream-admin-session-token' },
  });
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

