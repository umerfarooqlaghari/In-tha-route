const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
require('dotenv').config();

const routes = require('./routes');
const errorHandler = require('./middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 5000;
const NODE_ENV = process.env.NODE_ENV || 'development';

// Render terminates TLS at a proxy; needed for correct client IPs in rate limiting.
app.set('trust proxy', 1);

// Middleware
app.use(helmet());
app.use(cors());
// Stripe webhook (credits paid): needs the raw body to check Stripe's signature.
app.post(
  '/api/payments/stripe/webhook',
  express.raw({ type: '*/*', limit: '1mb' }),
  require('./utils/asyncHandler')(async (req, res) => {
    await require('./services/credits.service').handleWebhook(req.body.toString('utf8'), req.get('stripe-signature'));
    res.json({ received: true });
  })
);

// Photo uploads (receipts, driver documents, left-at-door photos) arrive as base64 JSON and need more room.
const smallJson = express.json({ limit: '100kb' });
const photoJson = express.json({ limit: '12mb' });
// Ad images and videos (Ads Manager) are sent as raw bytes with their own Content-Type.
const adMedia = express.raw({ type: () => true, limit: '31mb' });
app.use((req, res, next) =>
  (req.path === '/api/admin/ads/media'
    ? adMedia
    : /\/(receipts\/scan|documents\/[^/]+\/upload|batch\/leave-at-door)$/.test(req.path)
      ? photoJson
      : smallJson)(req, res, next)
);
app.use(express.urlencoded({ extended: true }));

// Swagger setup (development only)
if (NODE_ENV === 'development') {
  const swaggerOptions = {
    definition: {
      openapi: '3.0.0',
      info: {
        title: 'InThaRoute API',
        version: '1.0.0',
        description: 'InThaRoute Backend API Documentation',
      },
      servers: [
        {
          url: `http://localhost:${PORT}`,
          description: 'Development server',
        },
      ],
    },
    apis: ['./src/routes/*.js', './src/controllers/*.js'],
  };

  const swaggerSpec = swaggerJsdoc(swaggerOptions);
  app.use('/swagger', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}

// Routes
app.use('/api', routes);

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', message: 'InThaRoute API is running' });
});

app.use(errorHandler.notFound);
app.use(errorHandler);

module.exports = app;
