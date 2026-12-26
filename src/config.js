import 'dotenv/config';

process.env.TZ ||= 'Asia/Kolkata';
const env = process.env;
// Some hosting panels keep the quotes around a value.
const clean = (v) => (v || '').trim().replace(/^("|')([\s\S]*)\1$/, '$2');
const production = env.NODE_ENV === 'production';

export const config = {
  production,
  port: Number(env.PORT || 4000),
  jwtSecret: env.JWT_SECRET || 'change-me',
  // The private key is one line in .env, with \n where the line breaks were.
  firebase: {
    projectId: clean(env.FIREBASE_PROJECT_ID),
    clientEmail: clean(env.FIREBASE_CLIENT_EMAIL),
    privateKey: clean(env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, '\n'),
  },
  superAdmin: {
    name: clean(env.SUPER_ADMIN_NAME) || 'Super admin',
    email: clean(env.SUPER_ADMIN_EMAIL),
    password: env.SUPER_ADMIN_PASSWORD || '',
    phone: clean(env.SUPER_ADMIN_PHONE),
  },
  memory: env.FIRESTORE_MEMORY === 'true', // tests only: nothing is saved
  corsOrigins: (env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  uploadDir: env.UPLOAD_DIR || './uploads',
  trustProxy: Number(env.TRUST_PROXY || 0),
  messageProvider: env.MESSAGE_PROVIDER || 'console',
  webhookUrl: env.MESSAGE_WEBHOOK_URL || '',
  webhookToken: env.MESSAGE_WEBHOOK_TOKEN || '',
  smtpUrl: env.SMTP_URL || '',
  mailFrom: env.MAIL_FROM || 'SpicySpace <no-reply@example.com>',
};

if (!config.memory && !env.FIRESTORE_EMULATOR_HOST) {
  const { projectId, clientEmail, privateKey } = config.firebase;
  const missing = [[projectId, 'FIREBASE_PROJECT_ID'], [clientEmail, 'FIREBASE_CLIENT_EMAIL'], [privateKey, 'FIREBASE_PRIVATE_KEY']].filter(([v]) => !v).map(([, name]) => name);
  const wrongKey = privateKey && !/^-----BEGIN [A-Z ]*PRIVATE KEY-----\n[\s\S]+\n-----END [A-Z ]*PRIVATE KEY-----\s*$/.test(privateKey);
  if (missing.length || wrongKey) {
    console.error(missing.length ? `Add ${missing.join(', ')} to the .env file. The README shows where to find them.` : 'FIREBASE_PRIVATE_KEY is not complete. Copy the whole private_key value from the JSON file, in double quotes, including the \\n parts.');
    process.exit(1);
  }
}

// Refuse to go live with settings that are only safe on a developer's computer.
if (production) {
  const problems = [];
  if (config.memory) problems.push('FIRESTORE_MEMORY keeps nothing; remove it');
  if (config.jwtSecret === 'change-me' || config.jwtSecret.length < 32) problems.push('JWT_SECRET must be a random text of at least 32 characters');
  if (config.messageProvider === 'console') problems.push('MESSAGE_PROVIDER=console would print OTPs in the log; set up a real provider');
  if (config.messageProvider === 'webhook' && !config.webhookUrl) problems.push('MESSAGE_WEBHOOK_URL is missing');
  if (!config.smtpUrl) problems.push('SMTP_URL is missing; password reset codes could not be emailed');
  if (problems.length) {
    console.error('Cannot start in production:\n - ' + problems.join('\n - '));
    process.exit(1);
  }
}
