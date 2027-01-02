const express = require('express');
const crypto = require('crypto');
const db = require('../db/mockStore');

const router = express.Router();

// GET /api/mock-payments/products — List products with live stock
router.get('/products', (req, res) => {
  const products = db
    .prepare('SELECT id, name, category, price, stock FROM products ORDER BY id ASC')
    .all();
  res.json({ products });
});

// POST /api/mock-payments/orders — Create a PENDING order from cart items
router.post('/orders', (req, res) => {
  const { buyerName, buyerEmail, currency = 'USD', items = [] } = req.body;

  if (!buyerName || !buyerEmail || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'buyerName, buyerEmail, and at least one item are required' });
  }

  const createOrderTx = db.transaction(() => {
    const qtyMap = new Map();
    for (const item of items) {
      const pid = Number(item.productId);
      const qty = Number(item.quantity);
      if (!Number.isInteger(pid) || !Number.isInteger(qty) || qty <= 0) {
        throw new Error('INVALID_CART_ITEM');
      }
      qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
    }

    const lines = [];
    let totalAmount = 0;

    for (const [productId, quantity] of qtyMap.entries()) {
      const product = db
        .prepare('SELECT id, name, price, stock FROM products WHERE id = ?')
        .get(productId);
      if (!product) throw new Error(`PRODUCT_NOT_FOUND:${productId}`);
      if (product.stock < quantity) throw new Error(`INSUFFICIENT_STOCK:${product.name}`);

      const lineTotal = Number((product.price * quantity).toFixed(2));
      totalAmount = Number((totalAmount + lineTotal).toFixed(2));
      lines.push({
        productId: product.id,
        productName: product.name,
        quantity,
        unitPrice: Number(product.price.toFixed(2)),
        lineTotal,
      });
    }

    const orderRef = `ORD-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const orderInfo = db
      .prepare(`
        INSERT INTO orders (order_ref, buyer_name, buyer_email, currency, total_amount, status)
        VALUES (?, ?, ?, ?, ?, 'PENDING')
      `)
      .run(orderRef, buyerName.trim(), buyerEmail.trim(), currency, totalAmount);

    const orderId = orderInfo.lastInsertRowid;
    const insertLine = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const line of lines) {
      insertLine.run(
        orderId,
        line.productId,
        line.productName,
        line.quantity,
        line.unitPrice,
        line.lineTotal
      );
    }

    return { orderId, orderRef, totalAmount, currency, status: 'PENDING', items: lines };
  });

  try {
    const order = createOrderTx();
    res.status(201).json({ order });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/mock-payments/orders/:orderRef/pay — Simulate payment outcome & deduct stock
router.post('/orders/:orderRef/pay', (req, res) => {
  const { orderRef } = req.params;
  const { outcome = 'SUCCEEDED', paymentMethod = 'MOCK_CARD' } = req.body;

  const settleTx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM orders WHERE order_ref = ?').get(orderRef);
    if (!order) return { error: 'ORDER_NOT_FOUND', statusCode: 404 };

    // Idempotency: return existing state if already settled
    if (order.status !== 'PENDING') {
      const existingReceipt = db
        .prepare('SELECT * FROM payment_receipts WHERE order_id = ?')
        .get(order.id);
      return { alreadySettled: true, order, receipt: existingReceipt || null };
    }

    if (outcome === 'FAILED') {
      db.prepare(`
        UPDATE orders
        SET status = 'FAILED', payment_method = ?
        WHERE id = ? AND status = 'PENDING'
      `).run(paymentMethod, order.id);

      const failedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
      return { order: failedOrder, receipt: null };
    }

    const orderItems = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
    const deductStock = db.prepare(`
      UPDATE products
      SET stock = stock - ?
      WHERE id = ? AND stock >= ?
    `);

    for (const item of orderItems) {
      const updated = deductStock.run(item.quantity, item.product_id, item.quantity);
      if (updated.changes === 0) {
        db.prepare(`
          UPDATE orders
          SET status = 'OUT_OF_STOCK', payment_method = ?
          WHERE id = ? AND status = 'PENDING'
        `).run(paymentMethod, order.id);

        const oosOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
        return { error: `STOCK_DEPLETED:${item.product_name}`, order: oosOrder, statusCode: 409 };
      }
    }

    db.prepare(`
      UPDATE orders
      SET status = 'PAID', payment_method = ?, paid_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'PENDING'
    `).run(paymentMethod, order.id);

    const receiptNo = `RCPT-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const providerRef = `MOCK-TX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    db.prepare(`
      INSERT INTO payment_receipts (receipt_no, order_id, amount_paid, currency, payment_method, provider_ref)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(receiptNo, order.id, order.total_amount, order.currency, paymentMethod, providerRef);

    const paidOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
    const receipt = db.prepare('SELECT * FROM payment_receipts WHERE order_id = ?').get(order.id);

    return { order: paidOrder, receipt, items: orderItems };
  });

  try {
    const result = settleTx();
    if (result.error && result.statusCode) {
      return res.status(result.statusCode).json(result);
    }
    res.json(result);
  } catch (err) {
    console.error('Mock payment settlement error:', err);
    res.status(500).json({ error: 'Failed to process mock payment' });
  }
});

// GET /api/mock-payments/orders/:orderRef/receipt — Fetch full receipt + line items
router.get('/orders/:orderRef/receipt', (req, res) => {
  const order = db
    .prepare('SELECT * FROM orders WHERE order_ref = ?')
    .get(req.params.orderRef);

  if (!order) {
    return res.status(404).json({ error: 'Order not found' });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const receipt = db.prepare('SELECT * FROM payment_receipts WHERE order_id = ?').get(order.id);

  res.json({ order, items, receipt: receipt || null });
});

module.exports = router;