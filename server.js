require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { initDB } = require('./db');

const app = express();

// Save raw body for webhook HMAC verification
function rawBodySaver(req, res, buf) {
  req.rawBody = buf;
}

// Security middleware
app.use(helmet({ contentSecurityPolicy: false })); // CSP off: allows iyzico scripts
app.use(cors({ origin: process.env.BASE_URL, credentials: true }));

// Body parsers (verify saves raw body)
app.use(express.json({ verify: rawBodySaver }));
app.use(express.urlencoded({ extended: true, verify: rawBodySaver }));

// Rate limiting
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false });
const apiLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false });

// Routes
app.use('/api/auth', authLimiter, require('./routes/auth'));
app.use('/api/payment', require('./routes/payment'));
app.use('/api/subscription', apiLimiter, require('./routes/subscription'));

// Serve static files (index.html, etc.)
app.use(express.static('.'));

// Initialize database then start server (local dev) or export for Vercel
const PORT = process.env.PORT || 3000;

if (process.env.VERCEL) {
  // Vercel: initialize DB and export app
  initDB()
    .then(() => console.log('Database ready'))
    .catch(err => console.error('Failed to initialize database:', err));
  module.exports = app;
} else {
  initDB()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`\nCevaplarız server running at http://localhost:${PORT}`);
        console.log('iyzico env:', process.env.IYZICO_BASE_URL);
        if (!process.env.IYZICO_STARTER_PLAN_REF) {
          console.warn('\nWARNING: IYZICO_STARTER_PLAN_REF is not set. Run: node setup-iyzico.js\n');
        }
      });
    })
    .catch(err => {
      console.error('Failed to initialize database:', err);
      process.exit(1);
    });
}
