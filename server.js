const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { initDB, run, all, get } = require('./db');
const { makeToken, hashPass, checkPass, authMiddleware, requireRole } = require('./auth');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors:{origin:'*'} });

app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

// ===== HEALTH =====
app.get('/', (req,res)=> res.json({status:'ok', name:'Crystal Server'}));

// ===== РЕГИСТРАЦИЯ =====
app.post('/api/register', async (req,res)=>{
  const { nickname, email, password, device_id } = req.body;
  if(!nickname || !email || !password) return res.status(400).json({error:'Заполни все поля'});
  if(password.length < 4) return res.status(400).json({error:'Пароль короткий'});
  if(device_id){
    const ban = get('SELECT * FROM bans WHERE device_id=?', [device_id]);
    if(ban) return res.status(403).json({error:'Устройство заблокировано'});
  }
  const ex = get('SELECT id FROM users WHERE email=? OR nickname=?', [email, nickname]);
  if(ex) return res.status(400).json({error:'Email или ник занят'});
  const passHash = hashPass(password);
  run('INSERT INTO users (nickname,email,passHash,device_id,created_at) VALUES (?,?,?,?,?)',
      [nickname, email, passHash, device_id||'', Date.now()]);
  const u = get('SELECT * FROM users WHERE email=?', [email]);
  const token = makeToken(u);
  res.json({token, user: {id:u.id, nickname:u.nickname, email:u.email, balance:u.balance, role:u.role}});
});

// ===== ЛОГИН =====
app.post('/api/login', (req,res)=>{
  const { email, password, device_id } = req.body;
  if(!email || !password) return res.status(400).json({error:'Заполни поля'});
  if(device_id){
    const ban = get('SELECT * FROM bans WHERE device_id=?', [device_id]);
    if(ban) return res.status(403).json({error:'Устройство заблокировано'});
  }
  const u = get('SELECT * FROM users WHERE email=?', [email]);
  if(!u || !checkPass(password, u.passHash)) return res.status(400).json({error:'Неверный email или пароль'});
  if(u.blocked) return res.status(403).json({error:'Аккаунт заблокирован'});
  const token = makeToken(u);
  res.json({token, user: {id:u.id, nickname:u.nickname, email:u.email, balance:u.balance, role:u.role}});
});

// ===== ПРОФИЛЬ =====
app.get('/api/me', authMiddleware, (req,res)=>{
  const u = get('SELECT id,nickname,email,balance,role,vip,created_at FROM users WHERE id=?', [req.user.id]);
  res.json(u);
});
// ===== ПОПОЛНЕНИЕ =====
app.post('/api/topup', authMiddleware, (req,res)=>{
  const { amount, method, comment } = req.body;
  if(!amount || amount < 50) return res.status(400).json({error:'Минимум 50₽'});
  const crystals = amount + (amount >= 1000 ? Math.floor(amount*0.05) : 0);
  run('INSERT INTO topups (user_id,amount,crystals,method,comment,created_at) VALUES (?,?,?,?,?,?)',
      [req.user.id, amount, crystals, method||'card', comment||'', Date.now()]);
  res.json({ok:true, crystals});
});

app.get('/api/topups/my', authMiddleware, (req,res)=>{
  const rows = all('SELECT * FROM topups WHERE user_id=? ORDER BY created_at DESC LIMIT 10', [req.user.id]);
  res.json(rows);
});

app.get('/api/admin/topups', authMiddleware, requireRole('admin'), (req,res)=>{
  const rows = all('SELECT t.*, u.nickname FROM topups t JOIN users u ON u.id=t.user_id WHERE t.status=? ORDER BY t.created_at DESC', ['pending']);
  res.json(rows);
});

app.post('/api/admin/topup/:id/approve', authMiddleware, requireRole('admin'), (req,res)=>{
  const t = get('SELECT * FROM topups WHERE id=?', [req.params.id]);
  if(!t || t.status !== 'pending') return res.status(400).json({error:'Заявка не найдена'});
  run('UPDATE users SET balance = balance + ? WHERE id=?', [t.crystals, t.user_id]);
  run('UPDATE topups SET status=? WHERE id=?', ['approved', t.id]);
  res.json({ok:true});
});

app.post('/api/admin/topup/:id/reject', authMiddleware, requireRole('admin'), (req,res)=>{
  run('UPDATE topups SET status=? WHERE id=?', ['rejected', req.params.id]);
  res.json({ok:true});
});

// ===== ПРОМОКОДЫ =====
app.post('/api/promo/redeem', authMiddleware, (req,res)=>{
  const { code } = req.body;
  if(!code) return res.status(400).json({error:'Введи код'});
  const p = get('SELECT * FROM promos WHERE code=?', [code.toUpperCase()]);
  if(!p) return res.status(404).json({error:'Неверный код'});
  if(p.uses >= p.max_uses) return res.status(400).json({error:'Лимит использований'});
  const used = get('SELECT * FROM promo_uses WHERE user_id=? AND code=?', [req.user.id, code.toUpperCase()]);
  if(used) return res.status(400).json({error:'Ты уже использовал этот промокод'});
  run('INSERT INTO promo_uses (user_id,code) VALUES (?,?)', [req.user.id, code.toUpperCase()]);
  run('UPDATE promos SET uses = uses + 1 WHERE code=?', [code.toUpperCase()]);
  run('UPDATE users SET balance = balance + ? WHERE id=?', [p.amount, req.user.id]);
  res.json({ok:true, amount:p.amount});
});

// Owner: создать промокод
app.post('/api/owner/promo', authMiddleware, requireRole('owner'), (req,res)=>{
  const { code, amount, max_uses } = req.body;
  if(!code || !amount) return res.status(400).json({error:'Заполни'});
  const ex = get('SELECT * FROM promos WHERE code=?', [code.toUpperCase()]);
  if(ex) return res.status(400).json({error:'Код уже существует'});
  run('INSERT INTO promos (code,amount,max_uses,created_at) VALUES (?,?,?,?)',
      [code.toUpperCase(), amount, max_uses||1, Date.now()]);
  res.json({ok:true});
});

// Owner: список промокодов
app.get('/api/owner/promos', authMiddleware, requireRole('owner'), (req,res)=>{
  const rows = all('SELECT * FROM promos ORDER BY created_at DESC');
  res.json(rows);
});

// ===== АДМИН: ЮЗЕРЫ =====
app.get('/api/admin/users', authMiddleware, requireRole('admin'), (req,res)=>{
  const rows = all('SELECT id,nickname,email,balance,role,vip,blocked,device_id,created_at FROM users ORDER BY id DESC');
  res.json(rows);
});

// Назначить роль
app.post('/api/owner/set-role', authMiddleware, requireRole('owner'), (req,res)=>{
  const { user_id, role } = req.body;
  const allowed = ['user','tester','support','admin','owner'];
  if(!allowed.includes(role)) return res.status(400).json({error:'Некорректная роль'});
  const u = get('SELECT * FROM users WHERE id=?', [user_id]);
  if(!u) return res.status(404).json({error:'Юзер не найден'});
  // При назначении тестера — 45000 кристаллов
  if(role === 'tester' && u.role !== 'tester'){
    run('UPDATE users SET balance = balance + 45000 WHERE id=?', [user_id]);
  }
  run('UPDATE users SET role=? WHERE id=?', [role, user_id]);
  res.json({ok:true});
});

// Выдать/забрать кристаллы
app.post('/api/owner/give', authMiddleware, requireRole('owner'), (req,res)=>{
  const { user_id, amount } = req.body;
  if(!user_id || !amount) return res.status(400).json({error:'Заполни'});
  run('UPDATE users SET balance = balance + ? WHERE id=?', [amount, user_id]);
  res.json({ok:true});
});

// Бан аккаунта
app.post('/api/owner/ban-user', authMiddleware, requireRole('owner'), (req,res)=>{
  const { user_id, blocked } = req.body;
  run('UPDATE users SET blocked=? WHERE id=?', [blocked?1:0, user_id]);
  res.json({ok:true});
});

// Бан устройства
app.post('/api/owner/ban-device', authMiddleware, requireRole('owner'), (req,res)=>{
  const { device_id, reason } = req.body;
  if(!device_id) return res.status(400).json({error:'Нет device_id'});
  run('INSERT OR REPLACE INTO bans (device_id,reason,banned_at) VALUES (?,?,?)',
      [device_id, reason||'', Date.now()]);
  res.json({ok:true});
});

// ===== НАСТРОЙКИ (реквизиты, способы оплаты) =====
app.get('/api/settings', (req,res)=>{
  const rows = all('SELECT * FROM settings');
  const obj = {};
  rows.forEach(r=> obj[r.key] = r.value);
  res.json(obj);
});

app.post('/api/owner/settings', authMiddleware, requireRole('owner'), (req,res)=>{
  const { key, value } = req.body;
  if(!key) return res.status(400).json({error:'Нет ключа'});
  run('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)', [key, String(value)]);
  res.json({ok:true});
});

// ===== ПОИСК ЮЗЕРА ПО ID / НИКУ =====
app.get('/api/users/search', authMiddleware, (req,res)=>{
  const q = (req.query.q || '').trim();
  if(!q) return res.json([]);
  const rows = all('SELECT id,nickname,role FROM users WHERE nickname LIKE ? OR CAST(id AS TEXT) LIKE ? LIMIT 20',
      ['%'+q+'%', '%'+q+'%']);
  res.json(rows);
});

// ===== ЧАТ (Socket.IO) =====
io.on('connection', (socket)=>{
  console.log('🔌 Socket connected');
  socket.on('auth', (data)=>{
    if(data && data.userId) socket.join('user_'+data.userId);
  });
  socket.on('message', (data)=>{
    // data: {from, fromNick, to, text, at}
    io.to('user_'+data.to).emit('message', data);
  });
});

// ===== СТАРТ =====// ===== СОЗДАНИЕ ПЕРВОГО OWNER =====
app.post('/api/init-owner', (req,res)=>{
  const { nickname, email, password, secret } = req.body;
  if(secret !== 'CRYSTAL-INIT-2025') return res.status(403).json({error:'Неверный секрет'});
  const existing = get('SELECT id FROM users WHERE role=?', ['owner']);
  if(existing) return res.status(400).json({error:'Owner уже существует'});
  if(!nickname || !email || !password) return res.status(400).json({error:'Заполни поля'});
  const passHash = hashPass(password);
  run('INSERT INTO users (nickname,email,passHash,role,balance,created_at) VALUES (?,?,?,?,?,?)',
      [nickname, email, passHash, 'owner', 10000, Date.now()]);
  const u = get('SELECT * FROM users WHERE email=?', [email]);
  const token = makeToken(u);
  res.json({token, user: {id:u.id, nickname:u.nickname, email:u.email, balance:u.balance, role:u.role}});
});

(async ()=>{
  await initDB();
  server.listen(PORT, ()=> console.log(`🚀 Сервер: http://localhost:${PORT}`));
})();

