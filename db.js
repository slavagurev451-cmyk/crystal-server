const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_FILE = path.join(__dirname, 'crystal.db');
let db;

async function initDB(){
  const SQL = await initSqlJs();
  if(fs.existsSync(DB_FILE)){
    const buf = fs.readFileSync(DB_FILE);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }
  // Таблицы
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nickname TEXT UNIQUE,
      email TEXT UNIQUE,
      passHash TEXT,
      balance INTEGER DEFAULT 100,
      role TEXT DEFAULT 'user',
      vip INTEGER DEFAULT 0,
      blocked INTEGER DEFAULT 0,
      device_id TEXT,
      created_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS promos (
      code TEXT PRIMARY KEY,
      amount INTEGER,
      max_uses INTEGER DEFAULT 1,
      uses INTEGER DEFAULT 0,
      created_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS promo_uses (
      user_id INTEGER,
      code TEXT,
      PRIMARY KEY(user_id, code)
    );
    CREATE TABLE IF NOT EXISTS topups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      amount INTEGER,
      crystals INTEGER,
      method TEXT,
      comment TEXT,
      status TEXT DEFAULT 'pending',
      created_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS bans (
      device_id TEXT PRIMARY KEY,
      reason TEXT,
      banned_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
  saveDB();
  console.log('✅ DB готова');
}

function saveDB(){
  const data = db.export();
  fs.writeFileSync(DB_FILE, Buffer.from(data));
}

function run(sql, params=[]){
  db.run(sql, params);
  saveDB();
}

function all(sql, params=[]){
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while(stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function get(sql, params=[]){
  const rows = all(sql, params);
  return rows[0] || null;
}

module.exports = { initDB, run, all, get, saveDB };
