const express = require('express');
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

// GET /api/subscription/status
router.get('/status', requireAuth, async (req, res) => {
  const db = getDB();
  try {
    const subRow = await db.execute({
      sql: 'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      args: [req.userId],
    });
    const subscription = subRow.rows[0];

    if (!subscription) {
      return res.json({ plan: 'free', status: 'active', periodEnd: null, cancelAtPeriodEnd: false });
    }

    res.json({
      plan: subscription.plan,
      status: subscription.status,
      periodEnd: subscription.current_period_end,
      cancelAtPeriodEnd: subscription.cancel_at_period_end === 1,
    });
  } catch (err) {
    console.error('Status error:', err);
    res.status(500).json({ error: 'Abonelik bilgisi alınamadı.' });
  }
});

// POST /api/subscription/cancel
router.post('/cancel', requireAuth, async (req, res) => {
  const db = getDB();
  try {
    const subRow = await db.execute({
      sql: 'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      args: [req.userId],
    });
    const subscription = subRow.rows[0];

    if (!subscription || subscription.plan === 'free') {
      return res.status(400).json({ error: 'İptal edilecek aktif abonelik bulunamadı.' });
    }

    if (!subscription.iyzico_subscription_ref) {
      return res.status(400).json({ error: 'Abonelik referans kodu bulunamadı.' });
    }

    const iyzipay = getIyzipay();

    iyzipay.subscription.cancel({
      locale: Iyzipay.LOCALE.TR,
      subscriptionReferenceCode: subscription.iyzico_subscription_ref,
    }, async (err, result) => {
      if (err || result.status !== 'success') {
        console.error('Cancel error:', err || result);
        return res.status(500).json({ error: 'Abonelik iptal edilirken bir hata oluştu.' });
      }

      try {
        await db.execute({
          sql: "UPDATE subscriptions SET status = 'cancelled', cancel_at_period_end = 1, updated_at = datetime('now') WHERE id = ?",
          args: [subscription.id],
        });
        res.json({ message: 'Aboneliğiniz iptal edildi. Mevcut dönem sonunda sona erecek.' });
      } catch (dbErr) {
        console.error('DB error in cancel:', dbErr);
        res.status(500).json({ error: 'Abonelik iptal edilirken bir hata oluştu.' });
      }
    });
  } catch (err) {
    console.error('Cancel error:', err);
    res.status(500).json({ error: 'Abonelik iptal edilirken bir hata oluştu.' });
  }
});

module.exports = router;
