const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../db');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'secret_temporaire_a_changer';

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Vous devez être connecté pour témoigner.' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ message: 'Session expirée. Reconnectez-vous.' });
  }
}

// GET /api/testimonies -> témoignages approuvés
router.get('/', async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, title, content, city, display_mode, display_name, created_at
      FROM testimonies
      WHERE status = 'approuve'
      ORDER BY created_at DESC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Erreur get testimonies:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// GET /api/testimonies/:id -> détail d'un témoignage approuvé
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const [rows] = await db.query(
      `SELECT id, title, content, city, display_mode, display_name, created_at
       FROM testimonies
       WHERE id = ? AND status = 'approuve'`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Témoignage introuvable.' });
    }

    res.json(rows[0]);
  } catch (error) {
    console.error('Erreur get testimony detail:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// POST /api/testimonies -> créer un témoignage
router.post('/', requireAuth, async (req, res) => {
  try {
    const { title, content, city, display_mode, display_name } = req.body;

    if (!title || !content) {
      return res.status(400).json({ message: 'Le titre et le récit sont obligatoires.' });
    }

    await db.query(
      `INSERT INTO testimonies
        (user_id, title, content, city, display_mode, display_name)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        title.trim(),
        content.trim(),
        city ? city.trim() : null,
        display_mode || 'anonymous',
        display_name ? display_name.trim() : null,
      ]
    );

    res.status(201).json({
      message: 'Témoignage envoyé ! Il sera publié après modération.',
    });
  } catch (error) {
    console.error('❌ Erreur SQL post testimony:', error.message);
    res.status(500).json({
      message: 'Erreur serveur.',
      sqlError: error.message,
    });
  }
});

module.exports = router;