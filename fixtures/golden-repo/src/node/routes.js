import express from 'express';

const app = express();
const router = express.Router();

app.get('/healthz', (req, res) => res.json({ status: 'UP' }));
router.post('/v3/orders', (req, res) => res.status(201).json({}));
router.get('/v3/orders/:id', (req, res) => res.json({ id: req.params.id }));

app.use(router);

io.on('connection', socket => {
  socket.on('subscribe', () => {});
});
