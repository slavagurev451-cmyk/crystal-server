const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const SECRET = 'crystal-super-secret-2025';

function makeToken(user){
  return jwt.sign({id:user.id, role:user.role}, SECRET, {expiresIn:'30d'});
}

function verifyToken(token){
  try{ return jwt.verify(token, SECRET); }catch{ return null; }
}

function hashPass(pass){ return bcrypt.hashSync(pass, 10); }
function checkPass(pass, hash){ return bcrypt.compareSync(pass, hash); }

function authMiddleware(req,res,next){
  const h = req.headers.authorization || '';
  const token = h.replace('Bearer ','');
  const data = verifyToken(token);
  if(!data) return res.status(401).json({error:'Не авторизован'});
  req.user = data;
  next();
}

function requireRole(role){
  const levels = {user:0, tester:1, support:2, admin:3, owner:4};
  return (req,res,next)=>{
    if(!req.user) return res.status(401).json({error:'Не авторизован'});
    const userLevel = levels[req.user.role] || 0;
    const needLevel = levels[role] || 0;
    if(userLevel < needLevel) return res.status(403).json({error:'Нет доступа'});
    next();
  };
}

module.exports = { makeToken, verifyToken, hashPass, checkPass, authMiddleware, requireRole };
