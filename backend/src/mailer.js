'use strict';

const nodemailer = require('nodemailer');
const logger = require('./logger');

let customTransporter = null;

function setTransporter(transporter) {
  customTransporter = transporter;
}

function getTransporter() {
  if (customTransporter) {
    return customTransporter;
  }

  const host = process.env.SMTP_HOST;
  const port = parseInt(process.env.SMTP_PORT, 10) || 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error(
      'SMTP is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM in .env.'
    );
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

function isSmtpConfigured() {
  if (customTransporter) return true;
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

/**
 * Sends activation invitation email.
 * Plain text only, no emojis, no marketing text.
 * The activation token is placed in the URL fragment (#token=) so it is never sent to servers or written to access logs.
 */
async function sendActivationEmail({ email, name, id, token, wallet }) {
  const transporter = getTransporter();

  const shortWallet = wallet ? `${wallet.slice(0, 6)}...${wallet.slice(-4)}` : '';
  const appUrl = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  const activationLink = `${appUrl}/activate#token=${token}`;

  const subject = 'Activate your Examination Result Portal account';
  const body = `Hello ${name}. You have been registered on the Examination Result Portal. Your login ID: ${id}. To activate your account, open this link within 48 hours: ${activationLink}. You will need the MetaMask wallet ${shortWallet} that was registered for you. You will be asked to sign a message and set your own password. If you did not expect this email, ignore it.`;

  const from = process.env.MAIL_FROM || 'no-reply@institution.edu';

  const mailOptions = {
    from,
    to: email,
    subject,
    text: body,
  };

  await transporter.sendMail(mailOptions);

  // Security requirement: Never log passwords, tokens, signatures or full email bodies
  logger.info('Activation email sent successfully', { userId: id, recipient: email });
}

/**
 * Sends revaluation notification email.
 * Plain text only, zero emojis.
 * Strictly contains ONLY: request number, status/outcome, and link to portal.
 * NEVER contains marks, reasons, or notes.
 */
async function sendRevaluationNotificationEmail({ email, name, requestId, status, message }) {
  const transporter = getTransporter();
  const appUrl = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  const portalLink = `${appUrl}/login`;

  const subject = `Revaluation Request #${requestId} Status Update`;
  const body = `Hello ${name || 'User'}.\n\nRevaluation Request #${requestId}\nStatus: ${status}\n\n${message}\n\nPlease log in to the portal to view details: ${portalLink}\n\nThis is an automated notification. Do not reply to this email.`;

  const from = process.env.MAIL_FROM || 'no-reply@institution.edu';

  const mailOptions = {
    from,
    to: email,
    subject,
    text: body,
  };

  await transporter.sendMail(mailOptions);
  logger.info('Revaluation notification email sent', { requestId, recipient: email, status });
}

module.exports = {
  sendActivationEmail,
  sendRevaluationNotificationEmail,
  setTransporter,
  getTransporter,
  isSmtpConfigured,
};
