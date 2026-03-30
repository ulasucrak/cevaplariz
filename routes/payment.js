const express = require('express');
const crypto = require('crypto');
const Iyzipay = require('iyzipay');
const { getDB } = require('../db');
const requireAuth = require('../middleware/auth');

const router = express.Router();

function getIyzipay() {
  return new Iyzipay({
    apiKey: process.env.IYZICO_API_KEY,
    secretKey: process.env.IYZICO_SECRET_KEY,
    uri: process.env.IYZICO_BASE_URL,
  });
}

function getPlanRef(plan) {
  if (plan === 'starter') return process.env.IYZICO_STARTER_PLAN_REF;
  if (plan === 'pro') return process.env.IYZICO_PRO_PLAN_REF;
  return null;
}

// POST /api/payment/initialize
router.post('/initialize', requireAuth, async (req, res) => {
  const { plan } = req.body;

  if (!['starter', 'pro'].includes(plan)) {
    return res.status(400).json({ error: 'Geçersiz plan seçimi.' });
  }

  const planRef = getPlanRef(plan);
  if (!planRef) {
    return res.status(503).json({ error: 'Ödeme sistemi henüz yapılandırılmamış. Lütfen önce setup-iyzico.js çalıştırın.' });
  }

  const db = getDB();

  try {
    const userRow = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [req.userId] });
    const user = userRow.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    const nameParts = user.full_name.trim().split(' ');
    const firstName = nameParts[0];
    const lastName = nameParts.slice(1).join(' ') || nameParts[0];
    const conversationId = `checkout-${req.userId}-${Date.now()}`;

    const iyzipay = getIyzipay();

    const request = {
      locale: Iyzipay.LOCALE.TR,
      conversationId,
      customer: {
        name: firstName,
        surname: lastName,
        email: user.email,
        gsmNumber: user.phone || '+905350000000',
        billingAddress: {
          contactName: user.full_name,
          city: user.city || 'Istanbul',
          country: user.country || 'Turkey',
          address: 'N/A',
          zipCode: '00000',
        },
      },
      pricingPlanReferenceCode: planRef,
      subscriptionInitialStatus: 'ACTIVE',
      callbackUrl: `${process.env.BASE_URL}/api/payment/callback`,
    };

    iyzipay.subscriptionCheckoutForm.initialize(request, async (err, result) => {
      if (err) {
        console.error('iyzico initialize error:', err);
        return res.status(500).json({ error: 'Ödeme başlatılamadı.' });
      }
      if (result.status !== 'success') {
        console.error('iyzico initialize failed:', result);
        return res.status(400).json({ error: result.errorMessage || 'Ödeme başlatılamadı.' });
      }

      try {
        const subRow = await db.execute({
          sql: 'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1',
          args: [req.userId],
        });
        const sub = subRow.rows[0];

        if (sub) {
          await db.execute({
            sql: "UPDATE subscriptions SET plan = ?, status = 'pending', checkout_token = ?, updated_at = datetime('now') WHERE id = ?",
            args: [plan, result.token, sub.id],
          });
        } else {
          await db.execute({
            sql: 'INSERT INTO subscriptions (user_id, plan, status, checkout_token) VALUES (?, ?, ?, ?)',
            args: [req.userId, plan, 'pending', result.token],
          });
        }

        res.json({ checkoutFormContent: result.checkoutFormContent, token: result.token });
      } catch (dbErr) {
        console.error('DB error saving checkout token:', dbErr);
        res.status(500).json({ error: 'Ödeme başlatılamadı.' });
      }
    });
  } catch (err) {
    console.error('Initialize error:', err);
    res.status(500).json({ error: 'Ödeme başlatılamadı.' });
  }
});

// POST /api/payment/callback
router.post('/callback', async (req, res) => {
  const token = req.body.token || req.query.token;

  if (!token) {
    return res.redirect(`${process.env.BASE_URL}/?payment=fail`);
  }

  const iyzipay = getIyzipay();

  iyzipay.subscriptionCheckoutForm.retrieve({
    locale: Iyzipay.LOCALE.TR,
    checkoutFormToken: token,
  }, async (err, result) => {
    if (err) {
      console.error('iyzico retrieve error:', err);
      return res.redirect(`${process.env.BASE_URL}/?payment=fail`);
    }

    const db = getDB();

    try {
      if (result.status === 'success' && result.subscriptionStatus === 'ACTIVE') {
        const now = new Date();
        const periodEnd = new Date(now);
        periodEnd.setDate(periodEnd.getDate() + 30);

        await db.execute({
          sql: `UPDATE subscriptions SET
            status = 'active',
            iyzico_subscription_ref = ?,
            iyzico_customer_ref = ?,
            iyzico_pricing_plan_ref = ?,
            current_period_start = ?,
            current_period_end = ?,
            cancel_at_period_end = 0,
            updated_at = datetime('now')
          WHERE checkout_token = ?`,
          args: [
            result.referenceCode || null,
            result.customerReferenceCode || null,
            result.pricingPlanReferenceCode || null,
            now.toISOString(),
            periodEnd.toISOString(),
            token,
          ],
        });

        return res.redirect(`${process.env.BASE_URL}/?payment=success`);
      }

      await db.execute({
        sql: "UPDATE subscriptions SET plan = 'free', status = 'active', checkout_token = NULL, updated_at = datetime('now') WHERE checkout_token = ?",
        args: [token],
      });

      res.redirect(`${process.env.BASE_URL}/?payment=fail`);
    } catch (dbErr) {
      console.error('DB error in callback:', dbErr);
      res.redirect(`${process.env.BASE_URL}/?payment=fail`);
    }
  });
});

// POST /api/payment/webhook
router.post('/webhook', async (req, res) => {
  const signature = req.headers['x-iyz-signature'];
  if (signature && req.rawBody) {
    const expected = crypto
      .createHmac('sha1', process.env.IYZICO_SECRET_KEY)
      .update(req.rawBody)
      .digest('base64');
    if (expected !== signature) {
      console.warn('Webhook HMAC mismatch — rejecting');
      return res.status(401).end();
    }
  }

  const payload = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  const eventType = payload.eventType || payload.iyziEventType || 'UNKNOWN';
  const subscriptionRef = payload.subscriptionReferenceCode || payload.referenceCode || null;

  const db = getDB();

  try {
    await db.execute({
      sql: 'INSERT INTO webhook_events (event_type, payload, subscription_ref) VALUES (?, ?, ?)',
      args: [eventType, JSON.stringify(payload), subscriptionRef],
    });
  } catch (e) {
    console.error('Webhook log error:', e);
  }

  if (!subscriptionRef) {
    return res.json({ status: 'ok' });
  }

  try {
    if (eventType === 'SUBSCRIPTION_ORDER_SUCCESS') {
      const subRow = await db.execute({
        sql: 'SELECT * FROM subscriptions WHERE iyzico_subscription_ref = ?',
        args: [subscriptionRef],
      });
      const sub = subRow.rows[0];
      if (sub && sub.current_period_end) {
        const newEnd = new Date(sub.current_period_end);
        newEnd.setDate(newEnd.getDate() + 30);
        await db.execute({
          sql: "UPDATE subscriptions SET status = 'active', current_period_end = ?, updated_at = datetime('now') WHERE iyzico_subscription_ref = ?",
          args: [newEnd.toISOString(), subscriptionRef],
        });
      }
    } else if (eventType === 'SUBSCRIPTION_ORDER_FAILURE') {
      await db.execute({
        sql: "UPDATE subscriptions SET status = 'past_due', updated_at = datetime('now') WHERE iyzico_subscription_ref = ?",
        args: [subscriptionRef],
      });
    } else if (eventType === 'SUBSCRIPTION_CANCELED') {
      await db.execute({
        sql: "UPDATE subscriptions SET status = 'cancelled', updated_at = datetime('now') WHERE iyzico_subscription_ref = ?",
        args: [subscriptionRef],
      });
    }

    await db.execute({
      sql: 'UPDATE webhook_events SET processed = 1 WHERE subscription_ref = ? AND processed = 0',
      args: [subscriptionRef],
    });
  } catch (e) {
    console.error('Webhook processing error:', e);
  }

  res.json({ status: 'ok' });
});

module.exports = router;
