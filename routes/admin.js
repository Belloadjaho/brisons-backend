const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../db');
const upload = require('../middleware/upload');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'secret_temporaire_a_changer';

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Non autorisé.' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (payload.role !== 'admin') {
      return res.status(403).json({ message: 'Accès réservé aux administrateurs.' });
    }
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ message: 'Session expirée.' });
  }
}

// --- Stats ---
router.get('/stats', requireAdmin, async (req, res) => {
  try {
    const [[pending]] = await db.query(
      "SELECT COUNT(*) AS count FROM testimonies WHERE status = 'en_attente'"
    );
    const [[approved]] = await db.query(
      "SELECT COUNT(*) AS count FROM testimonies WHERE status = 'approuve'"
    );
    const [[rejected]] = await db.query(
      "SELECT COUNT(*) AS count FROM testimonies WHERE status = 'rejete'"
    );
    const [[donations]] = await db.query(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM donations WHERE status = 'confirme'"
    );
    const [[usersCount]] = await db.query('SELECT COUNT(*) AS count FROM users');

    res.json({
      pending: pending.count,
      approved: approved.count,
      rejected: rejected.count,
      totalTestimonies: approved.count,
      donationsTotal: Number(donations.total) || 0,
      usersCount: usersCount.count,
    });
  } catch (error) {
    console.error('Erreur stats:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// --- Témoignages ---
router.get('/testimonies', requireAdmin, async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT
        t.id, t.title, t.content, t.city, t.display_mode, t.display_name,
        t.status, t.created_at, t.moderated_at,
        u.name AS author_name, u.email AS author_email
      FROM testimonies t
      LEFT JOIN users u ON u.id = t.user_id
      ORDER BY t.created_at DESC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Erreur admin get testimonies:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

router.patch('/testimonies/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['approuve', 'rejete', 'en_attente'].includes(status)) {
      return res.status(400).json({ message: 'Statut invalide.' });
    }

    await db.query(
      'UPDATE testimonies SET status = ?, moderated_at = NOW() WHERE id = ?',
      [status, id]
    );

    res.json({ message: 'Statut mis à jour.' });
  } catch (error) {
    console.error('Erreur admin update:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// --- Liste des utilisateurs ---
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, name, email, role, created_at, is_blocked
      FROM users
      ORDER BY created_at DESC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Erreur admin get users:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// --- Bloquer / débloquer un utilisateur (ou admin) ---
router.patch('/users/:id/block', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { blocked } = req.body;

    if (id === req.user.id) {
      return res.status(400).json({
        message: 'Vous ne pouvez pas bloquer votre propre compte.',
      });
    }

    await db.query('UPDATE users SET is_blocked = ? WHERE id = ?', [
      blocked ? 1 : 0,
      id,
    ]);

    res.json({
      message: blocked ? 'Compte bloqué.' : 'Compte débloqué.',
    });
  } catch (error) {
    console.error('Erreur block user:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// --- Liste des admins ---
router.get('/admins', requireAdmin, async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT id, name, email, role, created_at, is_blocked
      FROM users
      WHERE role = 'admin'
      ORDER BY created_at DESC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Erreur admin get admins:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// --- Créer un nouvel admin ---
router.post('/admins', requireAdmin, async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Tous les champs sont obligatoires.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: 'Le mot de passe doit faire au moins 8 caractères.' });
    }

    const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ message: 'Cet email est déjà utilisé.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await db.query(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      [name.trim(), email.trim(), passwordHash, 'admin']
    );

    const [rows] = await db.query(
      'SELECT id, name, email, role, created_at, is_blocked FROM users WHERE email = ?',
      [email]
    );

    res.status(201).json({
      message: 'Administrateur créé avec succès.',
      admin: rows[0],
    });
  } catch (error) {
    console.error('Erreur create admin:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// =========================================================
// DONS (donations)
// =========================================================

// GET /api/admin/donations
router.get('/donations', requireAdmin, async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT
        d.id,
        d.user_id,
        d.amount,
        d.currency,
        d.destination_type,
        d.testimony_id,
        d.status,
        d.note,
        d.recorded_by,
        d.created_at,
        d.donor_name,
        d.proof_url,
        t.title AS testimony_title
      FROM donations d
      LEFT JOIN testimonies t ON t.id = d.testimony_id
      ORDER BY d.created_at DESC
    `);
    res.json(rows);
  } catch (error) {
    console.error('Erreur admin get donations:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

// POST /api/admin/donations (avec preuve de paiement)
router.post('/donations', requireAdmin, upload.single('proof'), async (req, res) => {
  try {
    const {
      amount,
      currency,
      destination_type,
      testimony_id,
      donor_name,
      status,
      note,
      recorded_by,
    } = req.body;

    if (!amount || Number(amount) <= 0) {
      return res.status(400).json({ message: 'Montant invalide.' });
    }

    if (!['ong', 'victime'].includes(destination_type)) {
      return res.status(400).json({ message: 'Destination invalide.' });
    }

    const finalStatus = ['confirme', 'en_attente', 'annule'].includes(status)
      ? status
      : 'confirme';

    const proofUrl = req.file ? `/uploads/donations/${req.file.filename}` : null;

    await db.query(
      `INSERT INTO donations
        (amount, currency, destination_type, testimony_id, donor_name, status, note, recorded_by, proof_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(amount),
        currency || 'FCFA',
        destination_type,
        destination_type === 'victime' && testimony_id ? testimony_id : null,
        donor_name || null,
        finalStatus,
        note || null,
        recorded_by || null,
        proofUrl,
      ]
    );

    res.status(201).json({
      message: 'Don enregistré avec succès.',
      proof_url: proofUrl,
    });
  } catch (error) {
    console.error('❌ Erreur post donation:', error.message);
    res.status(500).json({
      message: 'Erreur serveur.',
      sqlError: error.message,
    });
  }
});

// DELETE /api/admin/donations/:id
router.delete('/donations/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    await db.query('DELETE FROM donations WHERE id = ?', [id]);
    res.json({ message: 'Don supprimé.' });
  } catch (error) {
    console.error('Erreur delete donation:', error);
    res.status(500).json({ message: 'Erreur serveur.' });
  }
});

module.exports = router;