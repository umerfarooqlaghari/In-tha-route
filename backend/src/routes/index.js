const express = require('express');
const db = require('../config/db');

const router = express.Router();

router.use('/auth', require('./auth.routes'));
router.use('/restaurant', require('./restaurant.routes'));
router.use('/driver', require('./driver.routes'));
router.use('/admin', require('./admin.routes'));
router.use('/chat', require('./chat.routes'));

// Ads for the signed-in merchant or driver, and each ad's image or video (public).
const adsController = require('../controllers/ads.controller');
const asyncHandler = require('../utils/asyncHandler');
router.get('/ads', require('../middleware/authenticate'), asyncHandler(adsController.mine));
router.get('/ads/:id/media', asyncHandler(adsController.media));

// Merchant logos are public images (shown with a plain <img> on the web).
router.get('/files/logos/:id', require('../utils/asyncHandler')(require('../controllers/account.controller').logo));

/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Health check endpoint
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: API is healthy
 */
router.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

/**
 * @swagger
 * /api/health/db:
 *   get:
 *     summary: Database connectivity check
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Database is reachable
 *       503:
 *         description: Database is not reachable
 */
router.get('/health/db', async (req, res) => {
  try {
    const result = await db.query('SELECT NOW() AS now');
    res.json({ status: 'ok', database: 'connected', timestamp: result.rows[0].now });
  } catch (err) {
    console.error('Database health check failed:', err.message);
    res.status(503).json({ status: 'error', database: 'disconnected' });
  }
});

module.exports = router;
