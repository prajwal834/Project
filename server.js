const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const sql = require('mssql');
const nodemailer = require('nodemailer');
const questTemplates = require('./quest-templates');

const app = express();
const port = Number(process.env.PORT || 3000);
const allowedRoles = new Set(['student', 'officer', 'hr']);
const passwordHashBytes = 64;
const sessionCookieName = 'placementpilot_session';
const adminSessionCookieName = 'placementpilot_admin_session';
const sessionLifetimeSeconds = 12 * 60 * 60;
const rememberedSessionLifetimeSeconds = 30 * 24 * 60 * 60;
const adminSessionLifetimeSeconds = 30 * 60;
const sessions = new Map();
const adminSessions = new Map();
let poolPromise;
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (request, response) => response.status(429).json({ error: 'Too many authentication attempts. Try again later.' }),
});
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (request, response) => response.status(429).json({
    error: 'Too many password recovery requests. Wait 15 minutes before trying again.',
  }),
});
const phoneCodeRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (request, response) => response.status(429).json({ error: 'Too many verification code requests. Try again later.' }),
});
const phoneCodeVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (request, response) => response.status(429).json({ error: 'Too many verification attempts. Try again later.' }),
});
const questSubmissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (request, response) => response.status(429).json({ error: 'Too many quest submissions. Try again later.' }),
});
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', (request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '128kb' }));

function getPool() {
  const requiredSettings = ['SQL_SERVER', 'SQL_DATABASE', 'SQL_USER', 'SQL_PASSWORD'];
  const missingSettings = missingRequiredSettings(requiredSettings);
  if (missingSettings.length) {
    throw new Error(`Missing SQL configuration: ${missingSettings.join(', ')}`);
  }

  if (!poolPromise) {
    const config = {
      server: process.env.SQL_SERVER,
      database: process.env.SQL_DATABASE,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      options: {
        encrypt: process.env.SQL_ENCRYPT !== 'false',
        trustServerCertificate: process.env.SQL_TRUST_SERVER_CERTIFICATE === 'true',
      },
    };
    if (process.env.SQL_INSTANCE) {
      config.options.instanceName = process.env.SQL_INSTANCE;
    } else {
      config.port = Number(process.env.SQL_PORT || 1433);
    }
    const pool = new sql.ConnectionPool(config);
    poolPromise = pool.connect().catch((error) => {
      poolPromise = undefined;
      throw error;
    });
  }
  return poolPromise;
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    crypto.randomBytes(16, (saltError, salt) => {
      if (saltError) {
        reject(saltError);
        return;
      }
      crypto.scrypt(password, salt, passwordHashBytes, (hashError, hash) => {
        if (hashError) {
          reject(hashError);
          return;
        }
        resolve(`scrypt$${salt.toString('hex')}$${hash.toString('hex')}`);
      });
    });
  });
}

function verifyPassword(password, storedHash) {
  const [algorithm, saltHex, hashHex] = String(storedHash).split('$');
  if (algorithm !== 'scrypt' || !/^[a-f0-9]{32}$/i.test(saltHex) || !/^[a-f0-9]{128}$/i.test(hashHex)) {
    return Promise.resolve(false);
  }
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, Buffer.from(saltHex, 'hex'), passwordHashBytes, (error, actualHash) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(crypto.timingSafeEqual(actualHash, Buffer.from(hashHex, 'hex')));
    });
  });
}

function publicUser(record) {
  return {
    id: record.UserId,
    name: record.FullName,
    email: record.Email,
    role: record.Role,
    accessStatus: record.AccessStatus || 'approved',
    phoneVerified: Boolean(record.PhoneVerifiedAt),
    ...(record.PhoneVerifiedAt && record.PhoneNumber ? { phoneNumber: record.PhoneNumber } : {}),
    ...(record.Organization ? { organization: record.Organization } : {}),
    ...(record.College ? { college: record.College } : {}),
  };
}

function missingRequiredSettings(settings) {
  return settings.filter((setting) => {
    const value = process.env[setting]?.trim();
    return !value || value.startsWith('replace-with-') || value.includes('example.com');
  });
}

function sessionTokenHash(request) {
  const cookieHeader = request.headers.cookie || '';
  const token = cookieHeader.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${sessionCookieName}=`))
    ?.slice(sessionCookieName.length + 1);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getSession(request) {
  const tokenHash = sessionTokenHash(request);
  if (!tokenHash) return null;
  const session = sessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(tokenHash);
    return null;
  }
  return session;
}

function adminSessionTokenHash(request) {
  const cookieHeader = request.headers.cookie || '';
  const token = cookieHeader.split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${adminSessionCookieName}=`))
    ?.slice(adminSessionCookieName.length + 1);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getAdminSession(request) {
  const tokenHash = adminSessionTokenHash(request);
  if (!tokenHash) return null;
  const session = adminSessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    adminSessions.delete(tokenHash);
    return null;
  }
  return session;
}

function setSessionCookie(response, token, maxAgeSeconds) {
  const secureAttribute = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const maxAgeAttribute = Number.isSafeInteger(maxAgeSeconds) ? `; Max-Age=${maxAgeSeconds}` : '';
  response.append(
    'Set-Cookie',
    `${sessionCookieName}=${token}; Path=/; HttpOnly; SameSite=Strict${maxAgeAttribute}${secureAttribute}`,
  );
}

function setAdminSessionCookie(response, token, maxAgeSeconds = adminSessionLifetimeSeconds) {
  const secureAttribute = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  response.append(
    'Set-Cookie',
    `${adminSessionCookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secureAttribute}`,
  );
}

function createAdminSession(response) {
  const now = Date.now();
  for (const [tokenHash, session] of adminSessions) {
    if (session.expiresAt <= now) adminSessions.delete(tokenHash);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  adminSessions.set(tokenHash, { expiresAt: now + adminSessionLifetimeSeconds * 1000 });
  setAdminSessionCookie(response, token);
}

function requireAdminSession(request, response, next) {
  const session = getAdminSession(request);
  if (!session) return response.status(401).json({ error: 'Administrator sign-in is required.' });
  request.adminSession = session;
  next();
}

function safeStringEqual(value, expected) {
  const valueHash = crypto.createHash('sha256').update(value).digest();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(valueHash, expectedHash);
}

function createSession(response, account, rememberMe = false) {
  const now = Date.now();
  const lifetimeSeconds = rememberMe ? rememberedSessionLifetimeSeconds : sessionLifetimeSeconds;
  for (const [tokenHash, session] of sessions) {
    if (session.expiresAt <= now) sessions.delete(tokenHash);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  sessions.set(tokenHash, {
    user: publicUser(account),
    expiresAt: now + lifetimeSeconds * 1000,
  });
  setSessionCookie(response, token, rememberMe ? lifetimeSeconds : undefined);
}

function requireSession(request, response, next) {
  const session = getSession(request);
  if (!session) return response.status(401).json({ error: 'Sign in to continue.' });
  request.authSession = session;
  next();
}

function sqlUnavailableMessage(error, action) {
  const missingSettings = missingRequiredSettings(['SQL_SERVER', 'SQL_DATABASE', 'SQL_USER', 'SQL_PASSWORD']);
  if (error.code === 'EREQUEST' && /Invalid column name 'AccessStatus'/i.test(error.message || '')) {
    return 'Pending HR/TPO approval is not installed yet. Run migrations/006_pending_role_access.sql in the PlacementPilot database.';
  }
  if (missingSettings.length) {
    return `SQL Server is not configured. Add these settings to .env: ${missingSettings.join(', ')}.`;
  }
  if (error.message?.startsWith('Missing SQL configuration:')) {
    return `SQL Server is not configured. Add these settings to .env: ${error.message.slice('Missing SQL configuration:'.length).trim()}.`;
  }
  return `Could not ${action}. Verify SQL Server is running and the PlacementPilot database, Users table, and .env connection settings are correct.`;
}

function passwordRecoveryUnavailableMessage(error) {
  if (error.code === 'EREQUEST' && /Invalid object name ['"]dbo\.PasswordResetTokens['"]/i.test(error.message || '')) {
    return 'Password recovery is not installed yet. Run migrations/001_password_recovery.sql in the PlacementPilot database.';
  }
  return sqlUnavailableMessage(error, 'create a password recovery request');
}

function codingQuestUnavailableMessage(error, action) {
  if (error.code === 'EREQUEST' && /Invalid object name|Invalid column name/i.test(error.message || '')) {
    return 'Quest features are not installed yet. Run migrations/004_coding_quests.sql in the PlacementPilot database.';
  }
  return sqlUnavailableMessage(error, action);
}

function studentGroupUnavailableMessage(error, action) {
  if (error.code === 'EREQUEST' && /Invalid object name|Invalid column name/i.test(error.message || '')) {
    return 'College groups and friend lists are not installed yet. Run migrations/004_coding_quests.sql and migrations/005_student_friends.sql in the PlacementPilot database.';
  }
  return sqlUnavailableMessage(error, action);
}

function validateAccount({ name, email, password, role }, registering) {
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Enter a valid email address.';
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
    return 'Password must be between 8 and 256 characters.';
  }
  if (!allowedRoles.has(role)) return 'Choose a valid account role.';
  if (registering && (typeof name !== 'string' || !name.trim() || name.trim().length > 120)) {
    return 'Name is required and must be 120 characters or fewer.';
  }
  return null;
}

function requiredSettings(settings) {
  return missingRequiredSettings(settings);
}

function hashResetToken(token) {
  const pepper = process.env.RESET_TOKEN_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error('RESET_TOKEN_PEPPER must contain at least 32 characters.');
  return crypto.createHmac('sha256', pepper).update(token).digest('hex');
}

function hashResetCredential(userId, channel, token) {
  const pepper = process.env.RESET_TOKEN_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error('RESET_TOKEN_PEPPER must contain at least 32 characters.');
  return crypto.createHmac('sha256', pepper).update(`${userId}\0${channel}\0${token}`).digest('hex');
}

async function storeResetToken(database, userId, channel, token, lifetimeMinutes) {
  const transaction = new sql.Transaction(database);
  await transaction.begin();
  try {
    await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .input('Channel', sql.NVarChar(10), channel)
      .query(`
        UPDATE dbo.PasswordResetTokens
        SET UsedAt = SYSUTCDATETIME()
        WHERE UserId = @UserId AND Channel = @Channel AND UsedAt IS NULL;
      `);
    await new sql.Request(transaction)
      .input('UserId', sql.Int, userId)
      .input('Channel', sql.NVarChar(10), channel)
      .input('TokenHash', sql.Char(64), hashResetCredential(userId, channel, token))
      .input('LifetimeMinutes', sql.Int, lifetimeMinutes)
      .query(`
        INSERT INTO dbo.PasswordResetTokens (UserId, Channel, TokenHash, ExpiresAt)
        VALUES (@UserId, @Channel, @TokenHash, DATEADD(MINUTE, @LifetimeMinutes, SYSUTCDATETIME()));
      `);
    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      console.error('Recovery-code transaction rollback failed:', rollbackError.code || 'unknown error');
    }
    throw error;
  }
}

async function createResetCode(database, userId, channel) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    try {
      await storeResetToken(database, userId, channel, code, 10);
      return code;
    } catch (error) {
      if (![2601, 2627].includes(error.number) || attempt === 4) throw error;
    }
  }
  throw new Error('Could not generate a unique recovery code.');
}

function emailTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    requireTLS: process.env.SMTP_SECURE !== 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  });
}

function emailDeliveryErrorMessage(error) {
  const code = typeof error.code === 'string' ? error.code : '';
  if (code === 'EAUTH' || error.responseCode === 535) {
    return 'The email provider rejected the SMTP credentials. Check SMTP_USER and use an app password in SMTP_PASSWORD.';
  }
  if (['ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'ENOTFOUND'].includes(code)) {
    return 'Could not connect to the email provider. Check SMTP_HOST, SMTP_PORT, and outbound network access.';
  }
  if (code === 'EENVELOPE') {
    return 'The email provider rejected the sender address. Check that MAIL_FROM is permitted by your provider.';
  }
  return 'Could not deliver the recovery email. Check the SMTP settings and provider account.';
}

async function notifyAdminOfPendingRoleRequest(account) {
  const adminEmail = process.env.ADMIN_EMAIL?.trim();
  const missingMailSettings = requiredSettings(['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM']);
  if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail) || missingMailSettings.length) return false;
  try {
    await emailTransport().sendMail({
      from: process.env.MAIL_FROM,
      to: adminEmail,
      subject: `Pending ${account.Role === 'officer' ? 'TPO' : 'HR'} access request`,
      text: `${account.FullName} (${account.Email}) registered for ${account.Role === 'officer' ? 'placement officer / TPO' : 'Company HR'} access. Review this account in the PlacementPilot admin portal.`,
    });
    return true;
  } catch (caughtError) {
    console.error('Pending role request email failed:', caughtError.code || 'mail provider error');
    return false;
  }
}

async function sendSms(phone, message) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  const authorization = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authorization}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: phone, From: from, Body: message }),
  });
  if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}.`);
}

function phoneVerificationConfigurationError() {
  const missingSettings = requiredSettings([
    'SQL_SERVER',
    'SQL_DATABASE',
    'SQL_USER',
    'SQL_PASSWORD',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_FROM_NUMBER',
    'RESET_TOKEN_PEPPER',
  ]);
  if (process.env.RESET_TOKEN_PEPPER && process.env.RESET_TOKEN_PEPPER.length < 32) {
    missingSettings.push('RESET_TOKEN_PEPPER (at least 32 characters)');
  }
  return missingSettings.length
    ? `Phone verification is not configured. Add these settings to .env: ${missingSettings.join(', ')}.`
    : null;
}

function validatePhoneCodeRequest(request, response, next) {
  const body = request.body || {};
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    return response.status(400).json({ error: 'Enter a phone number in international format, including the country code.' });
  }
  const configurationError = phoneVerificationConfigurationError();
  if (configurationError) return response.status(503).json({ error: configurationError });
  return next();
}

app.post('/api/auth/profile/phone-code', requireSession, validatePhoneCodeRequest, phoneCodeRequestLimiter, async (request, response) => {
  const body = request.body || {};
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  let database;
  let challengeId;
  try {
    database = await getPool();
    await database.request().query(`
      DELETE FROM dbo.PhoneVerificationChallenges
      WHERE CreatedAt < DATEADD(DAY, -1, SYSUTCDATETIME());
    `);
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = await database.request()
      .input('Email', sql.NVarChar(254), request.authSession.user.email)
      .input('PhoneNumber', sql.NVarChar(16), phone)
      .input('CodeHash', sql.Char(64), hashResetToken(code))
      .query(`
        UPDATE dbo.PhoneVerificationChallenges
        SET UsedAt = SYSUTCDATETIME()
        WHERE Email = @Email AND PhoneNumber = @PhoneNumber AND UsedAt IS NULL;

        INSERT INTO dbo.PhoneVerificationChallenges (Email, PhoneNumber, CodeHash, ExpiresAt)
        OUTPUT INSERTED.ChallengeId
        VALUES (@Email, @PhoneNumber, @CodeHash, DATEADD(MINUTE, 10, SYSUTCDATETIME()));
      `);
    challengeId = challenge.recordset[0].ChallengeId;

    try {
      await sendSms(phone, `PlacementPilot verification code: ${code}. It expires in 10 minutes.`);
    } catch (deliveryError) {
      await database.request()
        .input('ChallengeId', sql.BigInt, challengeId)
        .query('UPDATE dbo.PhoneVerificationChallenges SET UsedAt = SYSUTCDATETIME() WHERE ChallengeId = @ChallengeId;');
      console.error('Profile phone verification SMS delivery failed:', deliveryError.code || 'provider error');
      return response.status(503).json({ error: 'Could not send the verification SMS. Check the SMS provider settings and try again.' });
    }

    return response.status(202).json({ message: 'Verification code sent. It expires in 10 minutes.' });
  } catch (caughtError) {
    console.error('Profile phone verification request failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({
      error: 'Could not request a verification code. Check SQL Server, the SMS provider settings, and the phone verification table.',
    });
  }
});

app.post('/api/auth/register', authLimiter, async (request, response) => {
  const body = request.body || {};
  const error = validateAccount(body, true);
  if (error) return response.status(400).json({ error });
  const email = body.email.trim().toLowerCase();
  const accessStatus = body.role === 'student' ? 'approved' : 'pending';
  try {
    const passwordHash = await hashPassword(body.password);
    const database = await getPool();
    const result = await database.request()
      .input('FullName', sql.NVarChar(120), body.name.trim())
      .input('Email', sql.NVarChar(254), email)
      .input('PasswordHash', sql.NVarChar(200), passwordHash)
      .input('PhoneNumber', sql.NVarChar(16), null)
      .input('Role', sql.NVarChar(20), body.role)
      .input('AccessStatus', sql.NVarChar(20), accessStatus)
      .query(`
        INSERT INTO dbo.Users (FullName, Email, PasswordHash, PhoneNumber, Role, AccessStatus)
        OUTPUT INSERTED.UserId, INSERTED.FullName, INSERTED.Email, INSERTED.Role, INSERTED.Organization,
               INSERTED.College, INSERTED.PhoneNumber, INSERTED.PhoneVerifiedAt, INSERTED.AccessStatus
        VALUES (@FullName, @Email, @PasswordHash, @PhoneNumber, @Role, @AccessStatus);
      `);
    const account = result.recordset[0];
    createSession(response, account);
    const adminEmailSent = accessStatus === 'pending'
      ? await notifyAdminOfPendingRoleRequest(account)
      : false;
    return response.status(201).json({ authenticated: true, accessStatus, adminEmailSent });
  } catch (caughtError) {
    if (caughtError.number === 2601 || caughtError.number === 2627) {
      return response.status(409).json({ error: 'An account with this email already exists.' });
    }
    console.error('Account registration failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'save your account') });
  }
});

app.post('/api/auth/login', authLimiter, async (request, response) => {
  const body = request.body || {};
  const error = validateAccount(body, false);
  if (error) return response.status(400).json({ error });

  try {
    const database = await getPool();
    const result = await database.request()
      .input('Email', sql.NVarChar(254), body.email.trim().toLowerCase())
      .query(`
        SELECT UserId, FullName, Email, PasswordHash, Role, Organization, College, PhoneNumber, PhoneVerifiedAt, AccessStatus
        FROM dbo.Users
        WHERE Email = @Email;
      `);
    const account = result.recordset[0];
    if (!account || account.Role !== body.role || !(await verifyPassword(body.password, account.PasswordHash))) {
      return response.status(401).json({ error: 'Email, password, or role is incorrect.' });
    }
    createSession(response, account, body.rememberMe === true);
    return response.json({ authenticated: true });
  } catch (caughtError) {
    console.error('Account sign-in failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'sign in') });
  }
});

app.get('/api/auth/session', (request, response) => {
  const session = getSession(request);
  if (!session) return response.status(401).json({ error: 'Sign in to continue.' });
  return response.json({ user: session.user });
});

app.post('/api/auth/logout', (request, response) => {
  const tokenHash = sessionTokenHash(request);
  if (tokenHash) sessions.delete(tokenHash);
  setSessionCookie(response, '', 0);
  return response.status(204).end();
});

app.post('/api/admin/login', authLimiter, (request, response) => {
  const body = request.body || {};
  const configuredUsername = process.env.ADMIN_USERNAME?.trim();
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredUsername || !configuredPassword || configuredPassword.length < 16) {
    return response.status(503).json({
      error: 'Admin sign-in is not configured. Set ADMIN_USERNAME and a strong ADMIN_PASSWORD in the private .env file.',
    });
  }
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const usernameMatches = safeStringEqual(username, configuredUsername);
  const passwordMatches = safeStringEqual(password, configuredPassword);
  if (!(usernameMatches && passwordMatches)) {
    return response.status(401).json({ error: 'Admin username or password is incorrect.' });
  }
  createAdminSession(response);
  return response.json({ authenticated: true });
});

app.get('/api/admin/session', (request, response) => {
  if (!getAdminSession(request)) {
    return response.status(401).json({ error: 'Administrator sign-in is required.' });
  }
  return response.json({ authenticated: true });
});

app.post('/api/admin/logout', (request, response) => {
  const tokenHash = adminSessionTokenHash(request);
  if (tokenHash) adminSessions.delete(tokenHash);
  setAdminSessionCookie(response, '', 0);
  return response.status(204).end();
});

app.get('/api/admin/users', requireAdminSession, async (request, response) => {
  const email = typeof request.query.email === 'string' ? request.query.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return response.status(400).json({ error: 'Enter the exact email address of the account to manage.' });
  }
  try {
    const database = await getPool();
    const result = await database.request()
      .input('Email', sql.NVarChar(254), email)
      .query(`
        SELECT TOP (1) UserId AS id, FullName AS name, Email AS email,
               Role AS role, Organization AS organization, College AS college,
               AccessStatus AS accessStatus
        FROM dbo.Users
        WHERE Email = @Email;
      `);
    if (!result.recordset[0]) return response.status(404).json({ error: 'No account was found with that email.' });
    return response.json({ user: result.recordset[0] });
  } catch (caughtError) {
    console.error('Admin account lookup failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'search for the account') });
  }
});

app.get('/api/admin/pending-users', requireAdminSession, async (request, response) => {
  try {
    const database = await getPool();
    const result = await database.request().query(`
      SELECT TOP (100)
          UserId AS id, FullName AS name, Email AS email, Role AS role,
          Organization AS organization, College AS college,
          AccessStatus AS accessStatus, CreatedAt AS createdAt
      FROM dbo.Users
      WHERE AccessStatus = N'pending' AND Role IN (N'hr', N'officer')
      ORDER BY CreatedAt, UserId;
    `);
    return response.json({ users: result.recordset });
  } catch (caughtError) {
    console.error('Pending account list failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'load pending access requests') });
  }
});

app.patch('/api/admin/users/:userId/role', requireAdminSession, async (request, response) => {
  const userId = Number(request.params.userId);
  const body = request.body || {};
  const role = body.role;
  const organization = typeof body.organization === 'string' ? body.organization.trim() : '';
  const college = typeof body.college === 'string' ? body.college.trim() : '';
  if (!Number.isSafeInteger(userId) || userId < 1) {
    return response.status(400).json({ error: 'Choose a valid account.' });
  }
  if (!allowedRoles.has(role)) {
    return response.status(400).json({ error: 'Choose Candidate, HR, or placement officer.' });
  }
  if (role === 'hr' && (!organization || organization.length > 120)) {
    return response.status(400).json({ error: 'Enter the company or organization name for HR access.' });
  }
  if (role === 'officer' && (!organization || organization.length > 120)) {
    return response.status(400).json({ error: 'Enter the institute name for placement officer access.' });
  }
  if (role === 'officer' && (!college || college.length > 120)) {
    return response.status(400).json({ error: 'Enter the college name for placement officer access.' });
  }

  try {
    const database = await getPool();
    const result = await database.request()
      .input('UserId', sql.Int, userId)
      .input('Role', sql.NVarChar(20), role)
      .input('Organization', sql.NVarChar(120), ['hr', 'officer'].includes(role) ? organization : null)
      .input('College', sql.NVarChar(120), role === 'officer' ? college : null)
      .query(`
        UPDATE dbo.Users
        SET Role = @Role,
            AccessStatus = N'approved',
            Organization = CASE WHEN @Role IN (N'hr', N'officer') THEN @Organization ELSE NULL END,
            College = CASE
              WHEN @Role = N'officer' THEN @College
              WHEN @Role = N'hr' THEN NULL
              ELSE College
            END
        OUTPUT INSERTED.UserId AS id, INSERTED.FullName AS name, INSERTED.Email AS email,
               INSERTED.Role AS role, INSERTED.Organization AS organization, INSERTED.College AS college,
               INSERTED.AccessStatus AS accessStatus
        WHERE UserId = @UserId;
      `);
    const account = result.recordset[0];
    if (!account) return response.status(404).json({ error: 'No account was found with that ID.' });
    for (const [tokenHash, session] of sessions) {
      if (session.user.id === userId) sessions.delete(tokenHash);
    }
    return response.json({ user: account });
  } catch (caughtError) {
    console.error('Admin role update failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'update the account role') });
  }
});

app.patch('/api/auth/profile', requireSession, async (request, response) => {
  const body = request.body || {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const hasOrganization = Object.prototype.hasOwnProperty.call(body, 'organization');
  const organization = typeof body.organization === 'string' ? body.organization.trim() : '';
  const hasCollege = Object.prototype.hasOwnProperty.call(body, 'college');
  const college = typeof body.college === 'string' ? body.college.trim() : '';
  if (!name || name.length > 120) {
    return response.status(400).json({ error: 'Name is required and must be 120 characters or fewer.' });
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return response.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (hasOrganization && (!organization || organization.length > 120)) {
    return response.status(400).json({ error: 'Organization is required and must be 120 characters or fewer.' });
  }
  if (hasCollege && (!college || college.length > 120)) {
    return response.status(400).json({ error: 'College is required and must be 120 characters or fewer.' });
  }
  if (hasCollege && !['student', 'officer'].includes(request.authSession.user.role)) {
    return response.status(403).json({ error: 'Only students and placement officers can update a college.' });
  }
  const assignedCollege = request.authSession.user.college;
  if (
    hasCollege
    && request.authSession.user.role === 'officer'
    && assignedCollege
    && assignedCollege.trim().toLowerCase() !== college.toLowerCase()
  ) {
    return response.status(403).json({ error: 'Your TPO college is fixed. Contact an administrator to change the assignment.' });
  }

  try {
    const database = await getPool();
    const result = await database.request()
      .input('UserId', sql.Int, request.authSession.user.id)
      .input('FullName', sql.NVarChar(120), name)
      .input('Email', sql.NVarChar(254), email)
      .input('UpdateOrganization', sql.Bit, hasOrganization)
      .input('Organization', sql.NVarChar(120), hasOrganization ? organization : null)
      .input('UpdateCollege', sql.Bit, hasCollege)
      .input('College', sql.NVarChar(120), hasCollege ? college : null)
      .query(`
        UPDATE dbo.Users
        SET FullName = @FullName,
            Email = @Email,
            Organization = CASE WHEN @UpdateOrganization = 1 THEN @Organization ELSE Organization END,
            College = CASE WHEN @UpdateCollege = 1 THEN @College ELSE College END
        OUTPUT INSERTED.UserId, INSERTED.FullName, INSERTED.Email, INSERTED.Role, INSERTED.Organization,
               INSERTED.College, INSERTED.PhoneNumber, INSERTED.PhoneVerifiedAt, INSERTED.AccessStatus
        WHERE UserId = @UserId;
      `);
    if (!result.recordset[0]) return response.status(404).json({ error: 'Account was not found.' });
    request.authSession.user = publicUser(result.recordset[0]);
    return response.json({ user: request.authSession.user });
  } catch (caughtError) {
    if (caughtError.number === 2601 || caughtError.number === 2627) {
      return response.status(409).json({ error: 'An account with this email already exists.' });
    }
    console.error('Account profile update failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: sqlUnavailableMessage(caughtError, 'update your account') });
  }
});

app.post('/api/auth/profile/phone', requireSession, phoneCodeVerifyLimiter, async (request, response) => {
  const body = request.body || {};
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!/^\+[1-9]\d{7,14}$/.test(phone) || !/^\d{6}$/.test(code)) {
    return response.status(400).json({ error: 'Enter the phone number and six-digit verification code.' });
  }

  const missingSettings = requiredSettings(['SQL_SERVER', 'SQL_DATABASE', 'SQL_USER', 'SQL_PASSWORD', 'RESET_TOKEN_PEPPER']);
  if (process.env.RESET_TOKEN_PEPPER && process.env.RESET_TOKEN_PEPPER.length < 32) {
    missingSettings.push('RESET_TOKEN_PEPPER (at least 32 characters)');
  }
  if (missingSettings.length) {
    return response.status(503).json({ error: `Phone verification is not configured. Add these settings to .env: ${missingSettings.join(', ')}.` });
  }

  let transaction;
  try {
    const database = await getPool();
    transaction = new sql.Transaction(database);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const challengeResult = await new sql.Request(transaction)
      .input('Email', sql.NVarChar(254), request.authSession.user.email)
      .input('PhoneNumber', sql.NVarChar(16), phone)
      .query(`
        SELECT TOP (1) ChallengeId, CodeHash, Attempts
        FROM dbo.PhoneVerificationChallenges WITH (UPDLOCK, ROWLOCK)
        WHERE Email = @Email AND PhoneNumber = @PhoneNumber
          AND UsedAt IS NULL AND ExpiresAt > SYSUTCDATETIME() AND Attempts < 5
        ORDER BY CreatedAt DESC;
      `);
    const challenge = challengeResult.recordset[0];
    if (!challenge) {
      await transaction.rollback();
      transaction = null;
      return response.status(400).json({ error: 'The phone verification code is invalid or expired. Request a new code.' });
    }

    const submittedHash = Buffer.from(hashResetToken(code), 'hex');
    const expectedHash = Buffer.from(challenge.CodeHash, 'hex');
    if (!crypto.timingSafeEqual(submittedHash, expectedHash)) {
      const attempts = challenge.Attempts + 1;
      await new sql.Request(transaction)
        .input('ChallengeId', sql.BigInt, challenge.ChallengeId)
        .input('Attempts', sql.TinyInt, attempts)
        .query(`
          UPDATE dbo.PhoneVerificationChallenges
          SET Attempts = @Attempts,
              UsedAt = CASE WHEN @Attempts >= 5 THEN SYSUTCDATETIME() ELSE UsedAt END
          WHERE ChallengeId = @ChallengeId;
        `);
      await transaction.commit();
      transaction = null;
      return response.status(400).json({ error: 'The phone verification code is invalid or expired. Request a new code.' });
    }

    const accountResult = await new sql.Request(transaction)
      .input('UserId', sql.Int, request.authSession.user.id)
      .input('PhoneNumber', sql.NVarChar(16), phone)
      .query(`
        UPDATE dbo.Users
        SET PhoneNumber = @PhoneNumber, PhoneVerifiedAt = SYSUTCDATETIME()
        OUTPUT INSERTED.UserId, INSERTED.FullName, INSERTED.Email, INSERTED.Role, INSERTED.Organization,
               INSERTED.College, INSERTED.PhoneNumber, INSERTED.PhoneVerifiedAt, INSERTED.AccessStatus
        WHERE UserId = @UserId;
      `);
    if (!accountResult.recordset[0]) {
      await transaction.rollback();
      transaction = null;
      return response.status(404).json({ error: 'Account was not found.' });
    }
    await new sql.Request(transaction)
      .input('ChallengeId', sql.BigInt, challenge.ChallengeId)
      .query('UPDATE dbo.PhoneVerificationChallenges SET UsedAt = SYSUTCDATETIME() WHERE ChallengeId = @ChallengeId;');
    await transaction.commit();
    transaction = null;
    request.authSession.user = publicUser(accountResult.recordset[0]);
    return response.json({ user: request.authSession.user });
  } catch (caughtError) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Phone verification transaction rollback failed:', rollbackError.code || 'unknown error');
      }
    }
    console.error('Profile phone verification failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: 'Could not verify the phone number. Check SQL Server and try again.' });
  }
});

app.post('/api/auth/forgot-password', forgotPasswordLimiter, async (request, response) => {
  const body = request.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const channel = body.channel;
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return response.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (!['email', 'phone'].includes(channel)) {
    return response.status(400).json({ error: 'Choose email or phone recovery.' });
  }
  if (channel === 'phone' && !/^\+[1-9]\d{7,14}$/.test(phone)) {
    return response.status(400).json({ error: 'Enter the phone number saved on your account in international format.' });
  }

  const providerSettings = channel === 'email'
    ? ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM']
    : ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'];
  const missingSettings = requiredSettings([
    'SQL_SERVER',
    'SQL_DATABASE',
    'SQL_USER',
    'SQL_PASSWORD',
    ...providerSettings,
  ]);
  if (requiredSettings(['RESET_TOKEN_PEPPER']).length || process.env.RESET_TOKEN_PEPPER.length < 32) {
    missingSettings.push('RESET_TOKEN_PEPPER (at least 32 characters)');
  }
  if (missingSettings.length) {
    const setupInstructions = channel === 'email' && process.env.SMTP_HOST?.trim() === 'smtp.gmail.com'
      ? ' For Gmail, use a Google App Password (not your regular password) for SMTP_PASSWORD, then restart npm start.'
      : ' Restart npm start after updating .env.';
    return response.status(503).json({
      error: `${channel === 'email' ? 'Email recovery' : 'Recovery'} is not configured. Add these settings to a private .env file: ${missingSettings.join(', ')}.${setupInstructions}`,
    });
  }

  let account;
  let token;
  try {
    const database = await getPool();
    const accountResult = await database.request()
      .input('Email', sql.NVarChar(254), email)
      .input('PhoneNumber', sql.NVarChar(16), phone || null)
      .query(`
        SELECT UserId, Email, PhoneNumber, PhoneVerifiedAt
        FROM dbo.Users
        WHERE Email = @Email
          AND (@PhoneNumber IS NULL OR (PhoneNumber = @PhoneNumber AND PhoneVerifiedAt IS NOT NULL));
      `);
    account = accountResult.recordset[0];
    if (account && (channel === 'email' || account.PhoneVerifiedAt)) {
      token = await createResetCode(database, account.UserId, channel);
    }
  } catch (caughtError) {
    console.error('Password recovery request failed:', caughtError.code || 'database error');
    return response.status(503).json({ error: passwordRecoveryUnavailableMessage(caughtError) });
  }

  if (account && (channel === 'email' || account.PhoneVerifiedAt)) {
    try {
      if (channel === 'email') {
        await emailTransport().sendMail({
          from: process.env.MAIL_FROM,
          to: account.Email,
          subject: 'PlacementPilot password recovery code',
          text: `Your PlacementPilot password recovery code is ${token}. It expires in 10 minutes. If you did not request this, ignore this message.`,
          html: `<p>Your PlacementPilot password recovery code is <strong>${token}</strong>.</p><p>It expires in 10 minutes. If you did not request this, ignore this message.</p>`,
        });
      } else {
        await sendSms(account.PhoneNumber, `PlacementPilot reset code: ${token}. It expires in 10 minutes. If you did not request this, ignore this message.`);
      }
    } catch (deliveryError) {
      console.error('Password recovery message delivery failed:', deliveryError.code || 'provider error');
      const error = channel === 'email'
        ? emailDeliveryErrorMessage(deliveryError)
        : 'Could not deliver the recovery message. Check the SMS provider settings and try again.';
      return response.status(503).json({ error });
    }
  }

  return response.status(202).json({
    message: 'If the details match an account, recovery instructions will be sent. If none arrive, contact the administrator.',
  });
});

app.post('/api/auth/verify-reset-code', resetPasswordLimiter, async (request, response) => {
  const body = request.body || {};
  const channel = body.channel;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!['email', 'phone'].includes(channel) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) {
    return response.status(400).json({ error: 'Enter your account email and the six-digit recovery code.' });
  }
  const missingSettings = requiredSettings(['SQL_SERVER', 'SQL_DATABASE', 'SQL_USER', 'SQL_PASSWORD', 'RESET_TOKEN_PEPPER']);
  if (process.env.RESET_TOKEN_PEPPER && process.env.RESET_TOKEN_PEPPER.length < 32) {
    missingSettings.push('RESET_TOKEN_PEPPER (at least 32 characters)');
  }
  if (missingSettings.length) {
    return response.status(503).json({ error: `Password recovery is not configured. Add these settings to .env: ${missingSettings.join(', ')}.` });
  }

  let transaction;
  try {
    const database = await getPool();
    transaction = new sql.Transaction(database);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const resetResult = await new sql.Request(transaction)
      .input('Email', sql.NVarChar(254), email)
      .input('Channel', sql.NVarChar(10), channel)
      .query(`
        SELECT TOP (1) reset.ResetId, reset.UserId, reset.TokenHash, reset.Attempts
        FROM dbo.PasswordResetTokens AS reset WITH (UPDLOCK, ROWLOCK)
        INNER JOIN dbo.Users AS account ON account.UserId = reset.UserId
        WHERE account.Email = @Email AND reset.Channel = @Channel
          AND reset.UsedAt IS NULL AND reset.ExpiresAt > SYSUTCDATETIME() AND reset.Attempts < 5
        ORDER BY reset.CreatedAt DESC;
      `);
    const reset = resetResult.recordset[0];
    if (!reset) {
      await transaction.rollback();
      transaction = null;
      return response.status(400).json({ error: 'This recovery code is invalid or expired. Request a new code.' });
    }

    const submittedHash = Buffer.from(hashResetCredential(reset.UserId, channel, code), 'hex');
    const expectedHash = Buffer.from(reset.TokenHash, 'hex');
    if (!crypto.timingSafeEqual(submittedHash, expectedHash)) {
      const attempts = reset.Attempts + 1;
      await new sql.Request(transaction)
        .input('ResetId', sql.BigInt, reset.ResetId)
        .input('Attempts', sql.TinyInt, attempts)
        .query(`
          UPDATE dbo.PasswordResetTokens
          SET Attempts = @Attempts,
              UsedAt = CASE WHEN @Attempts >= 5 THEN SYSUTCDATETIME() ELSE UsedAt END
          WHERE ResetId = @ResetId;
        `);
      await transaction.commit();
      transaction = null;
      return response.status(400).json({ error: 'This recovery code is invalid or expired. Request a new code.' });
    }

    const grant = crypto.randomBytes(32).toString('base64url');
    await new sql.Request(transaction)
      .input('ResetId', sql.BigInt, reset.ResetId)
      .input('TokenHash', sql.Char(64), hashResetCredential(reset.UserId, channel, grant))
      .query(`
        UPDATE dbo.PasswordResetTokens
        SET TokenHash = @TokenHash, ExpiresAt = DATEADD(MINUTE, 10, SYSUTCDATETIME()), Attempts = 0
        WHERE ResetId = @ResetId;
      `);
    await transaction.commit();
    transaction = null;
    return response.json({ grant });
  } catch (caughtError) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Recovery-code transaction rollback failed:', rollbackError.code || 'unknown error');
      }
    }
    console.error('Recovery-code verification failed:', caughtError.code || 'database error');
    return response.status(503).json({ error: 'Could not verify the recovery code. Try again later.' });
  }
});

app.post('/api/auth/reset-password', resetPasswordLimiter, async (request, response) => {
  const body = request.body || {};
  const { channel, password, confirmPassword } = body;
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const grant = typeof body.grant === 'string' ? body.grant.trim() : '';
  if (!['email', 'phone'].includes(channel)) {
    return response.status(400).json({ error: 'Invalid password recovery request.' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
    return response.status(400).json({ error: 'Password must be between 8 and 256 characters.' });
  }
  if (password !== confirmPassword) {
    return response.status(400).json({ error: 'The new passwords do not match.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[A-Za-z0-9_-]{43}$/.test(grant)) {
    return response.status(400).json({ error: 'Verify the recovery code before choosing a new password.' });
  }
  const missingResetSettings = requiredSettings([
    'SQL_SERVER',
    'SQL_DATABASE',
    'SQL_USER',
    'SQL_PASSWORD',
    'RESET_TOKEN_PEPPER',
  ]);
  if (process.env.RESET_TOKEN_PEPPER && process.env.RESET_TOKEN_PEPPER.length < 32) {
    missingResetSettings.push('RESET_TOKEN_PEPPER (at least 32 characters)');
  }
  if (missingResetSettings.length) {
    return response.status(503).json({
      error: `Password reset is not configured. Add these settings to .env: ${missingResetSettings.join(', ')}.`,
    });
  }

  let transaction;
  try {
    const database = await getPool();
    transaction = new sql.Transaction(database);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const resetResult = await new sql.Request(transaction)
      .input('Channel', sql.NVarChar(10), channel)
      .input('Email', sql.NVarChar(254), email)
      .query(`
        SELECT TOP (1) reset.ResetId, reset.UserId, reset.TokenHash, reset.Attempts
        FROM dbo.PasswordResetTokens AS reset WITH (UPDLOCK, ROWLOCK)
        INNER JOIN dbo.Users AS account ON account.UserId = reset.UserId
        WHERE reset.Channel = @Channel AND account.Email = @Email
          AND reset.UsedAt IS NULL AND reset.ExpiresAt > SYSUTCDATETIME() AND reset.Attempts < 5
        ORDER BY reset.CreatedAt DESC;
      `);
    const reset = resetResult.recordset[0];
    if (!reset) {
      await transaction.rollback();
      transaction = null;
      return response.status(400).json({ error: 'This recovery code or link is invalid or expired.' });
    }

    if (!crypto.timingSafeEqual(
      Buffer.from(reset.TokenHash, 'hex'),
      Buffer.from(hashResetCredential(reset.UserId, channel, grant), 'hex'),
    )) {
      const attempts = reset.Attempts + 1;
      await new sql.Request(transaction)
        .input('ResetId', sql.BigInt, reset.ResetId)
        .input('Attempts', sql.TinyInt, attempts)
        .query(`
          UPDATE dbo.PasswordResetTokens
          SET Attempts = @Attempts,
              UsedAt = CASE WHEN @Attempts >= 5 THEN SYSUTCDATETIME() ELSE UsedAt END
          WHERE ResetId = @ResetId;
        `);
      await transaction.commit();
      transaction = null;
      return response.status(400).json({ error: 'This recovery code or link is invalid or expired.' });
    }

    const passwordHash = await hashPassword(password);
    await new sql.Request(transaction)
      .input('UserId', sql.Int, reset.UserId)
      .input('PasswordHash', sql.NVarChar(200), passwordHash)
      .query('UPDATE dbo.Users SET PasswordHash = @PasswordHash WHERE UserId = @UserId;');
    await new sql.Request(transaction)
      .input('UserId', sql.Int, reset.UserId)
      .query(`
        UPDATE dbo.PasswordResetTokens
        SET UsedAt = SYSUTCDATETIME()
        WHERE UserId = @UserId AND UsedAt IS NULL;
      `);
    await transaction.commit();
    for (const [tokenHash, session] of sessions) {
      if (session.user.id === reset.UserId) sessions.delete(tokenHash);
    }
    return response.json({ message: 'Password updated. You can now sign in with your new password.' });
  } catch (caughtError) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Password recovery transaction rollback failed:', rollbackError.code || 'unknown error');
      }
    }
    console.error('Password update failed:', caughtError.code || 'database error');
    return response.status(503).json({ error: 'Could not update your password. Try again later.' });
  }
});

app.get('/api/quests/templates', requireSession, (request, response) => {
  if (request.authSession.user.accessStatus !== 'approved' || !['hr', 'officer'].includes(request.authSession.user.role)) {
    return response.status(403).json({ error: 'Only HR and placement officers can publish quests.' });
  }
  return response.json({ templates: questTemplates });
});

app.get('/api/quests', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.accessStatus === 'approved' && user.role === 'officer' && !user.college) {
    return response.status(400).json({ error: 'Set your TPO college before viewing college quests.' });
  }
  if (user.accessStatus === 'pending' && !['hr', 'officer'].includes(user.role)) {
    return response.status(403).json({ error: 'Quest preview is available only to pending HR and TPO accounts.' });
  }

  try {
    const database = await getPool();
    let quests;
    let students = [];
    if (user.accessStatus === 'pending') {
      const result = await database.request()
        .input('College', sql.NVarChar(120), user.college || null)
        .query(`
          SELECT TOP (100)
              quest.QuestId, quest.Category, quest.Title, quest.Prompt, quest.Points, quest.CreatedAt
          FROM dbo.CodingQuests AS quest
          WHERE quest.IsActive = 1
            AND
            (
                quest.CreatorRole = N'hr'
                OR (quest.CreatorRole = N'officer' AND @College IS NOT NULL AND quest.College = @College)
            )
          ORDER BY quest.CreatedAt DESC, quest.QuestId DESC;
        `);
      quests = result.recordset;
    } else if (user.role === 'student') {
      const result = await database.request()
        .input('StudentId', sql.Int, user.id)
        .input('College', sql.NVarChar(120), user.college || null)
        .query(`
          SELECT TOP (100)
              quest.QuestId, quest.Category, quest.Title, quest.Prompt, quest.Points, quest.CreatedAt,
              creator.FullName AS CreatorName,
              submission.SubmissionId, submission.Language, submission.Solution, submission.SubmittedAt,
              submission.VerifiedAt, submission.PointsAwarded
          FROM dbo.CodingQuests AS quest
          INNER JOIN dbo.Users AS creator ON creator.UserId = quest.CreatedByUserId
          LEFT JOIN dbo.CodingQuestSubmissions AS submission
              ON submission.QuestId = quest.QuestId AND submission.StudentId = @StudentId
          WHERE quest.IsActive = 1
            AND
            (
                quest.CreatorRole = N'hr'
                OR (quest.CreatorRole = N'officer' AND @College IS NOT NULL AND quest.College = @College)
            )
          ORDER BY quest.CreatedAt DESC, quest.QuestId DESC;
        `);
      quests = result.recordset;
    } else {
      const result = await database.request()
        .input('CreatorUserId', sql.Int, user.id)
        .input('CreatorRole', sql.NVarChar(20), user.role)
        .input('College', sql.NVarChar(120), user.college || null)
        .query(`
          SELECT TOP (200)
              quest.QuestId, quest.Category, quest.Title, quest.Prompt, quest.Points, quest.CreatedAt,
              submission.SubmissionId, submission.Language, submission.Solution, submission.SubmittedAt,
              submission.VerifiedAt, submission.PointsAwarded,
              student.FullName AS StudentName, student.College AS StudentCollege
          FROM dbo.CodingQuests AS quest
          LEFT JOIN dbo.CodingQuestSubmissions AS submission ON submission.QuestId = quest.QuestId
          LEFT JOIN dbo.Users AS student ON student.UserId = submission.StudentId
          WHERE quest.CreatedByUserId = @CreatorUserId
            AND quest.CreatorRole = @CreatorRole
            AND
            (
                @CreatorRole = N'hr'
                OR
                (
                    quest.College = @College
                    AND (submission.SubmissionId IS NULL OR student.College = @College)
                )
            )
          ORDER BY quest.CreatedAt DESC, quest.QuestId DESC, submission.SubmittedAt DESC;
        `);
      quests = result.recordset;

      if (user.role === 'officer') {
        const groupResult = await database.request()
          .input('College', sql.NVarChar(120), user.college)
          .query(`
            SELECT UserId, FullName, College
            FROM dbo.Users
            WHERE Role = N'student' AND College = @College
            ORDER BY FullName, UserId;
          `);
        students = groupResult.recordset;
      }
    }

    return response.json({ quests, students });
  } catch (caughtError) {
    console.error('Coding quest list failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: codingQuestUnavailableMessage(caughtError, 'load quests') });
  }
});

app.post('/api/quests', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.accessStatus !== 'approved' || !['hr', 'officer'].includes(user.role)) {
    return response.status(403).json({ error: 'Only HR and placement officers can publish quests.' });
  }
  const templateKey = typeof request.body?.templateKey === 'string' ? request.body.templateKey : '';
  const template = questTemplates.find((item) => item.key === templateKey);
  if (!template) return response.status(400).json({ error: 'Choose a valid coding problem.' });
  if (user.role === 'officer' && !user.college) {
    return response.status(400).json({ error: 'Set your TPO college before publishing a college test.' });
  }

  try {
    const database = await getPool();
    const result = await database.request()
      .input('CreatedByUserId', sql.Int, user.id)
      .input('CreatorRole', sql.NVarChar(20), user.role)
      .input('College', sql.NVarChar(120), user.role === 'officer' ? user.college : null)
      .input('TemplateKey', sql.NVarChar(50), template.key)
      .input('Category', sql.NVarChar(60), template.category)
      .input('Title', sql.NVarChar(160), template.title)
      .input('Prompt', sql.NVarChar(3000), template.prompt)
      .input('Points', sql.Int, template.points)
      .query(`
        INSERT INTO dbo.CodingQuests
            (CreatedByUserId, CreatorRole, College, TemplateKey, Category, Title, Prompt, Points)
        OUTPUT INSERTED.QuestId, INSERTED.Category, INSERTED.Title, INSERTED.Prompt,
               INSERTED.Points, INSERTED.CreatedAt
        VALUES
            (@CreatedByUserId, @CreatorRole, @College, @TemplateKey, @Category, @Title, @Prompt, @Points);
      `);
    return response.status(201).json({ quest: result.recordset[0] });
  } catch (caughtError) {
    console.error('Coding quest publication failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: codingQuestUnavailableMessage(caughtError, 'publish the quest') });
  }
});

app.post('/api/quests/:questId/submissions', requireSession, questSubmissionLimiter, async (request, response) => {
  const user = request.authSession.user;
  if (user.role !== 'student') {
    return response.status(403).json({ error: 'Only students can submit quest solutions.' });
  }
  const questId = Number(request.params.questId);
  const language = typeof request.body?.language === 'string' ? request.body.language : '';
  const solution = typeof request.body?.solution === 'string' ? request.body.solution.trim() : '';
  if (!Number.isSafeInteger(questId) || questId < 1) {
    return response.status(400).json({ error: 'Choose a valid quest.' });
  }
  if (!solution || solution.length > 20000) {
    return response.status(400).json({ error: 'Enter a solution of 1 to 20,000 characters.' });
  }
  if (!['JavaScript', 'Python', 'SQL', 'Other'].includes(language)) {
    return response.status(400).json({ error: 'Choose a supported solution language.' });
  }

  let transaction;
  try {
    const database = await getPool();
    const availableQuest = await database.request()
      .input('QuestId', sql.Int, questId)
      .input('College', sql.NVarChar(120), user.college || null)
      .query(`
        SELECT QuestId
        FROM dbo.CodingQuests
        WHERE QuestId = @QuestId AND IsActive = 1
          AND
          (
              CreatorRole = N'hr'
              OR (CreatorRole = N'officer' AND @College IS NOT NULL AND College = @College)
          );
      `);
    if (!availableQuest.recordset.length) {
      return response.status(404).json({ error: 'That quest is not available to your account.' });
    }

    transaction = new sql.Transaction(database);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const existingResult = await new sql.Request(transaction)
      .input('QuestId', sql.Int, questId)
      .input('StudentId', sql.Int, user.id)
      .query(`
        SELECT SubmissionId, VerifiedAt
        FROM dbo.CodingQuestSubmissions WITH (UPDLOCK, HOLDLOCK)
        WHERE QuestId = @QuestId AND StudentId = @StudentId;
      `);
    const existing = existingResult.recordset[0];
    if (existing?.VerifiedAt) {
      await transaction.rollback();
      transaction = null;
      return response.status(409).json({ error: 'This solution has already been verified and can no longer be changed.' });
    }

    const submissionRequest = new sql.Request(transaction)
      .input('QuestId', sql.Int, questId)
      .input('StudentId', sql.Int, user.id)
      .input('Language', sql.NVarChar(30), language)
      .input('Solution', sql.NVarChar(sql.MAX), solution);
    const savedResult = existing
      ? await submissionRequest
        .input('SubmissionId', sql.Int, existing.SubmissionId)
        .query(`
          UPDATE dbo.CodingQuestSubmissions
          SET Language = @Language, Solution = @Solution, SubmittedAt = SYSUTCDATETIME()
          OUTPUT INSERTED.SubmissionId, INSERTED.Language, INSERTED.Solution, INSERTED.SubmittedAt,
                 INSERTED.VerifiedAt, INSERTED.PointsAwarded
          WHERE SubmissionId = @SubmissionId AND VerifiedAt IS NULL;
        `)
      : await submissionRequest
        .query(`
                 INSERT INTO dbo.CodingQuestSubmissions (QuestId, StudentId, Language, Solution)
                 OUTPUT INSERTED.SubmissionId, INSERTED.Language, INSERTED.Solution, INSERTED.SubmittedAt,
                 INSERTED.VerifiedAt, INSERTED.PointsAwarded
                 VALUES (@QuestId, @StudentId, @Language, @Solution);
        `);
    await transaction.commit();
    transaction = null;
    return response.status(existing ? 200 : 201).json({ submission: savedResult.recordset[0] });
  } catch (caughtError) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error('Quest submission rollback failed:', rollbackError.code || 'unknown error');
      }
    }
    console.error('Coding quest submission failed:', caughtError.code || caughtError.number || 'database error');
    if ([2601, 2627].includes(caughtError.number)) {
      return response.status(409).json({ error: 'A solution for this quest already exists. Refresh and try again.' });
    }
    return response.status(503).json({ error: codingQuestUnavailableMessage(caughtError, 'save the quest solution') });
  }
});

app.post('/api/quests/:questId/submissions/:submissionId/verify', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.accessStatus !== 'approved' || !['hr', 'officer'].includes(user.role)) {
    return response.status(403).json({ error: 'Only the quest owner can verify a solution.' });
  }
  const questId = Number(request.params.questId);
  const submissionId = Number(request.params.submissionId);
  if (!Number.isSafeInteger(questId) || questId < 1 || !Number.isSafeInteger(submissionId) || submissionId < 1) {
    return response.status(400).json({ error: 'Choose a valid quest submission.' });
  }
  if (user.role === 'officer' && !user.college) {
    return response.status(400).json({ error: 'Set your TPO college before reviewing submissions.' });
  }

  try {
    const database = await getPool();
    const updateResult = await database.request()
      .input('QuestId', sql.Int, questId)
      .input('SubmissionId', sql.Int, submissionId)
      .input('ReviewerId', sql.Int, user.id)
      .input('CreatorRole', sql.NVarChar(20), user.role)
      .input('College', sql.NVarChar(120), user.college || null)
      .query(`
        UPDATE submission
        SET VerifiedByUserId = @ReviewerId,
            VerifiedAt = SYSUTCDATETIME(),
            PointsAwarded = quest.Points
        OUTPUT INSERTED.SubmissionId, INSERTED.PointsAwarded, INSERTED.VerifiedAt
        FROM dbo.CodingQuestSubmissions AS submission
        INNER JOIN dbo.CodingQuests AS quest ON quest.QuestId = submission.QuestId
        INNER JOIN dbo.Users AS student ON student.UserId = submission.StudentId
        WHERE submission.SubmissionId = @SubmissionId
          AND submission.QuestId = @QuestId
          AND submission.VerifiedAt IS NULL
          AND quest.CreatedByUserId = @ReviewerId
          AND quest.CreatorRole = @CreatorRole
          AND
          (
              @CreatorRole = N'hr'
              OR (quest.College = @College AND student.College = @College)
          );
      `);
    if (updateResult.recordset[0]) {
      return response.json({ verified: true, ...updateResult.recordset[0] });
    }

    const existingResult = await database.request()
      .input('QuestId', sql.Int, questId)
      .input('SubmissionId', sql.Int, submissionId)
      .input('ReviewerId', sql.Int, user.id)
      .input('CreatorRole', sql.NVarChar(20), user.role)
      .input('College', sql.NVarChar(120), user.college || null)
      .query(`
        SELECT submission.SubmissionId, submission.VerifiedAt, submission.PointsAwarded
        FROM dbo.CodingQuestSubmissions AS submission
        INNER JOIN dbo.CodingQuests AS quest ON quest.QuestId = submission.QuestId
        INNER JOIN dbo.Users AS student ON student.UserId = submission.StudentId
        WHERE submission.SubmissionId = @SubmissionId
          AND submission.QuestId = @QuestId
          AND quest.CreatedByUserId = @ReviewerId
          AND quest.CreatorRole = @CreatorRole
          AND
          (
              @CreatorRole = N'hr'
              OR (quest.College = @College AND student.College = @College)
          );
      `);
    const existing = existingResult.recordset[0];
    if (!existing) return response.status(404).json({ error: 'Submission not found or you do not own this quest.' });
    if (existing.VerifiedAt) {
      return response.json({ verified: true, alreadyVerified: true, ...existing });
    }
    return response.status(409).json({ error: 'This submission could not be verified. Refresh and try again.' });
  } catch (caughtError) {
    console.error('Coding quest verification failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: codingQuestUnavailableMessage(caughtError, 'verify the quest solution') });
  }
});

app.get('/api/quests/leaderboard', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.accessStatus !== 'approved') {
    return response.status(403).json({ error: 'Rankings are available after administrator approval.' });
  }
  if (user.role === 'officer' && !user.college) {
    return response.status(400).json({ error: 'Set your TPO college before viewing its rankings.' });
  }

  try {
    const database = await getPool();
    const result = await database.request()
      .input('College', sql.NVarChar(120), user.role === 'officer' ? user.college : null)
      .input('UserId', sql.Int, user.id)
      .query(`
        WITH Scores AS
        (
            SELECT student.UserId, student.FullName, student.College,
                   SUM(submission.PointsAwarded) AS Points,
                   COUNT(*) AS VerifiedQuests
            FROM dbo.Users AS student
            INNER JOIN dbo.CodingQuestSubmissions AS submission ON submission.StudentId = student.UserId
            WHERE student.Role = N'student'
              AND submission.VerifiedAt IS NOT NULL
              AND submission.PointsAwarded > 0
              AND (@College IS NULL OR student.College = @College)
            GROUP BY student.UserId, student.FullName, student.College
        ),
        Ranked AS
        (
            SELECT ROW_NUMBER() OVER
                       (ORDER BY Points DESC, FullName ASC, UserId ASC) AS RankNum,
                   UserId, FullName, College, Points, VerifiedQuests
            FROM Scores
        )
        SELECT RankNum, UserId, FullName, College, Points, VerifiedQuests
        FROM Ranked
        WHERE RankNum <= 100 OR UserId = @UserId
        ORDER BY RankNum;
      `);
    return response.json({ rankings: result.recordset });
  } catch (caughtError) {
    console.error('Coding quest leaderboard failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: codingQuestUnavailableMessage(caughtError, 'load the quest rankings') });
  }
});

app.get('/api/students/college-group', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.role !== 'student') {
    return response.status(403).json({ error: 'Only students can view their college group.' });
  }
  if (!user.college) {
    return response.status(400).json({ error: 'Set your college in your student profile to view your college group.' });
  }

  try {
    const database = await getPool();
    const [studentsResult, friendsResult] = await Promise.all([
      database.request()
        .input('StudentId', sql.Int, user.id)
        .input('College', sql.NVarChar(120), user.college)
        .query(`
          SELECT student.UserId, student.FullName, student.College,
                 CAST(CASE WHEN friendship.FriendId IS NULL THEN 0 ELSE 1 END AS BIT) AS IsFriend
          FROM dbo.Users AS student
          LEFT JOIN dbo.StudentFriends AS friendship
            ON friendship.StudentId = @StudentId AND friendship.FriendId = student.UserId
          WHERE student.Role = N'student'
            AND student.UserId <> @StudentId
            AND student.College = @College
          ORDER BY student.FullName, student.UserId;
        `),
      database.request()
        .input('StudentId', sql.Int, user.id)
        .query(`
          SELECT friend.UserId, friend.FullName, friend.College
          FROM dbo.StudentFriends AS friendship
          INNER JOIN dbo.Users AS friend ON friend.UserId = friendship.FriendId
          WHERE friendship.StudentId = @StudentId
            AND friend.Role = N'student'
          ORDER BY friend.FullName, friend.UserId;
        `),
    ]);
    return response.json({
      college: user.college,
      students: studentsResult.recordset,
      friends: friendsResult.recordset,
    });
  } catch (caughtError) {
    console.error('Student college group load failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: studentGroupUnavailableMessage(caughtError, 'load your college group') });
  }
});

app.post('/api/students/friends/:friendId', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.role !== 'student') {
    return response.status(403).json({ error: 'Only students can manage a student friends list.' });
  }
  const friendId = Number(request.params.friendId);
  if (!Number.isSafeInteger(friendId) || friendId < 1 || friendId === user.id) {
    return response.status(400).json({ error: 'Choose another student from your college group.' });
  }
  if (!user.college) {
    return response.status(400).json({ error: 'Set your college in your student profile before adding friends.' });
  }

  try {
    const database = await getPool();
    const eligibleFriend = await database.request()
      .input('FriendId', sql.Int, friendId)
      .input('College', sql.NVarChar(120), user.college)
      .query(`
        SELECT UserId
        FROM dbo.Users
        WHERE UserId = @FriendId AND Role = N'student' AND College = @College;
      `);
    if (!eligibleFriend.recordset.length) {
      return response.status(404).json({ error: 'That student is not in your college group.' });
    }

    const result = await database.request()
      .input('StudentId', sql.Int, user.id)
      .input('FriendId', sql.Int, friendId)
      .query(`
        INSERT INTO dbo.StudentFriends (StudentId, FriendId)
        OUTPUT INSERTED.FriendId
        SELECT @StudentId, @FriendId
        WHERE NOT EXISTS
        (
            SELECT 1
            FROM dbo.StudentFriends
            WHERE StudentId = @StudentId AND FriendId = @FriendId
        );
      `);
    return response.status(result.recordset.length ? 201 : 200).json({ added: Boolean(result.recordset.length) });
  } catch (caughtError) {
    if (caughtError.number === 2601 || caughtError.number === 2627) {
      return response.json({ added: false });
    }
    console.error('Student friend add failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: studentGroupUnavailableMessage(caughtError, 'add this student to your friends') });
  }
});

app.delete('/api/students/friends/:friendId', requireSession, async (request, response) => {
  const user = request.authSession.user;
  if (user.role !== 'student') {
    return response.status(403).json({ error: 'Only students can manage a student friends list.' });
  }
  const friendId = Number(request.params.friendId);
  if (!Number.isSafeInteger(friendId) || friendId < 1 || friendId === user.id) {
    return response.status(400).json({ error: 'Choose a valid friend to remove.' });
  }

  try {
    const database = await getPool();
    await database.request()
      .input('StudentId', sql.Int, user.id)
      .input('FriendId', sql.Int, friendId)
      .query(`
        DELETE FROM dbo.StudentFriends
        WHERE StudentId = @StudentId AND FriendId = @FriendId;
      `);
    return response.status(204).end();
  } catch (caughtError) {
    console.error('Student friend removal failed:', caughtError.code || caughtError.number || 'database error');
    return response.status(503).json({ error: studentGroupUnavailableMessage(caughtError, 'remove this student from your friends') });
  }
});

app.use('/api', (request, response) => response.status(404).json({ error: 'API route not found.' }));
app.use('/api', (error, request, response, next) => {
  if (response.headersSent) return next(error);
  const status = Number.isInteger(error.status) ? error.status : 500;
  console.error('API request failed:', error.code || error.type || 'unexpected error');
  return response.status(status).json({
    error: status === 400 ? 'Invalid API request.' : 'The API could not process the request.',
  });
});
const protectedPageRoles = new Map([
  ['/student-dashboard.html', 'student'],
  ['/officer-dashboard.html', 'officer'],
  ['/hr-dashboard.html', 'hr'],
  ['/jobs.html', 'student'],
]);
const protectedPages = new Set([
  ...protectedPageRoles.keys(),
  '/dashboard.html',
  '/quest.html',
  '/pending-access.html',
]);
app.use((request, response, next) => {
  if (!['/admin-login.html', '/admin-access.html'].includes(request.path)) return next();
  response.set('Cache-Control', 'private, no-store');
  const adminSession = getAdminSession(request);
  if (request.path === '/admin-access.html' && !adminSession) {
    return response.redirect('/admin-login.html');
  }
  if (request.path === '/admin-login.html' && adminSession) {
    return response.redirect('/admin-access.html');
  }
  return next();
});
app.use((request, response, next) => {
  if (!protectedPages.has(request.path)) return next();
  response.set('Cache-Control', 'private, no-store');
  const session = getSession(request);
  if (!session) return response.redirect('/?auth=required');
  if (session.user.accessStatus === 'pending' && !['/pending-access.html', '/quest.html'].includes(request.path)) {
    return response.redirect('/pending-access.html');
  }
  if (request.path === '/pending-access.html' && session.user.accessStatus !== 'pending') {
    const dashboard = {
      student: '/student-dashboard.html',
      officer: '/officer-dashboard.html',
      hr: '/hr-dashboard.html',
    }[session.user.role];
    return response.redirect(dashboard || '/');
  }
  const requiredRole = protectedPageRoles.get(request.path);
  if (requiredRole && session.user.role !== requiredRole) {
    const dashboard = {
      student: '/student-dashboard.html',
      officer: '/officer-dashboard.html',
      hr: '/hr-dashboard.html',
    }[session.user.role];
    return response.redirect(dashboard || '/');
  }
  return next();
});
app.use(express.static(path.join(__dirname), { dotfiles: 'deny', index: 'index.html' }));

app.listen(port, () => {
  console.log(`PlacementPilot is available at http://localhost:${port}`);
});
