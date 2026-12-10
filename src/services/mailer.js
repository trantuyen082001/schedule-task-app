// Mail sending. Uses SMTP when SMTP_HOST is set; otherwise a "dry-run" JSON transport
// that builds the message without sending it (safe for local dev and tests).
const nodemailer = require('nodemailer');
const config = require('../config');

let transport = null;
let currentMode = 'dry-run';

function createDefaultTransport() {
  const s = config.smtp;
  if (s.host) {
    currentMode = 'smtp';
    return nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.port === 465,
      auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    });
  }
  currentMode = 'dry-run';
  return nodemailer.createTransport({ jsonTransport: true });
}

async function send(message) {
  if (!transport) transport = createDefaultTransport();
  return transport.sendMail({ from: config.smtp.from, ...message });
}

// setTransport(null) restores the default transport (used by tests).
function setTransport(t) {
  transport = t;
}

module.exports = { send, setTransport, mode: () => currentMode };
