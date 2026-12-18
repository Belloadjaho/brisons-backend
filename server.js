const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const testimonyRoutes = require('./routes/testimonies');
const adminRoutes = require('./routes/admin');

const app = express();

// ✅ CORS : autorise le local + le site Vercel
app.use(cors({
  origin: [
    'http://localhost:5173',
    'https://brisons-le-silence.vercel.app',
    'https://www.brisons-le-silence.vercel.app',
  ],
  credentials: true,
}));

app.use(express.json());

// ✅ Servir les fichiers uploadés (preuves de paiement, etc.)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use('/api/auth', authRoutes);
app.use('/api/testimonies', testimonyRoutes);
app.use('/api/admin', adminRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Serveur backend démarré sur http://localhost:${PORT}`);
});