const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDB } = require('../db');
const requireAuth = require('../middleware/auth');

const router = express.Router();

function signToken(userId, email) {
  return jwt.sign({ userId, email }, process.env.JWT_SECRET, { expiresIn: '30d' });
}

function safeUser(user) {
  const { password_hash, ...safe } = user;
  return safe;
}

// POST /api/auth/register
router.post('/register', async (req, res) => {
  const { email, password, fullName, phone } = req.body;

  if (!email || !password || !fullName) {
    return res.status(400).json({ error: 'E-posta, şifre ve isim zorunludur.' });
  }
  if (typeof email !== 'string' || !email.includes('@')) {
    return res.status(400).json({ error: 'Geçerli bir e-posta adresi giriniz.' });
  }
  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Şifre en az 8 karakter olmalıdır.' });
  }
  if (typeof fullName !== 'string' || fullName.trim().length < 2) {
    return res.status(400).json({ error: 'Geçerli bir isim giriniz.' });
  }

  const db = getDB();
  const normalizedEmail = email.toLowerCase().trim();

  try {
    const existing = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [normalizedEmail] });
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Bu e-posta adresi zaten kayıtlı.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const insertResult = await db.execute({
      sql: 'INSERT INTO users (email, password_hash, full_name, phone) VALUES (?, ?, ?, ?)',
      args: [normalizedEmail, passwordHash, fullName.trim(), phone || null],
    });
    const userId = Number(insertResult.lastInsertRowid);

    await db.execute({
      sql: 'INSERT INTO subscriptions (user_id, plan, status) VALUES (?, ?, ?)',
      args: [userId, 'free', 'active'],
    });

    const userRow = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
    const subRow = await db.execute({ sql: 'SELECT * FROM subscriptions WHERE user_id = ?', args: [userId] });
    const token = signToken(userId, normalizedEmail);

    res.status(201).json({ token, user: safeUser(userRow.rows[0]), subscription: subRow.rows[0] });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Kayıt sırasında bir hata oluştu.' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'E-posta ve şifre zorunludur.' });
  }

  const db = getDB();
  const normalizedEmail = email.toLowerCase().trim();

  try {
    const userRow = await db.execute({ sql: 'SELECT * FROM users WHERE email = ?', args: [normalizedEmail] });
    const user = userRow.rows[0];

    if (!user) {
      return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
    }

    const subRow = await db.execute({
      sql: 'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      args: [user.id],
    });
    const token = signToken(Number(user.id), normalizedEmail);

    res.json({ token, user: safeUser(user), subscription: subRow.rows[0] || null });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Giriş sırasında bir hata oluştu.' });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  const db = getDB();
  try {
    const userRow = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [req.userId] });
    const user = userRow.rows[0];
    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }
    const subRow = await db.execute({
      sql: 'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      args: [req.userId],
    });
    res.json({ user: safeUser(user), subscription: subRow.rows[0] || null });
  } catch (err) {
    console.error('Me error:', err);
    res.status(500).json({ error: 'Kullanıcı bilgisi alınamadı.' });
  }
});

module.exports = router;
