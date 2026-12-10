const { onRequest } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const functions = require('firebase-functions');

initializeApp();
const db = getFirestore();
const secret = process.env.OTP_SECRET || '';
const emailHash = email => crypto.createHash('sha256').update(email.toLowerCase()).digest('hex');
const codeHash = (email, code) => crypto.createHmac('sha256', secret).update(email.toLowerCase() + ':' + code).digest('hex');

exports.emailOtp = onRequest({ cors: true, region: process.env.FUNCTION_REGION || 'us-central1' }, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: 'طريقة الطلب غير مدعومة' });
  if (!secret || !process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS || !process.env.MAIL_FROM)
    return res.status(503).json({ ok: false, message: 'خدمة البريد غير مكتملة الإعداد على الخادم' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const action = String(req.body?.action || '');
  const code = String(req.body?.code || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, message: 'البريد الإلكتروني غير صحيح' });
  const id = emailHash(email);
  const ref = db.collection('email_otps').doc(id);
  try {
    if (action === 'send') {
      const old = await ref.get();
      const now = Date.now();
      if (old.exists && old.data().lastSentAt && now - old.data().lastSentAt.toMillis() < 60_000)
        return res.status(429).json({ ok: false, message: 'انتظر دقيقة قبل طلب رمز جديد' });
      const otp = String(crypto.randomInt(100000, 1000000));
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || 'false') === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
      await transporter.sendMail({
        from: process.env.MAIL_FROM,
        to: email,
        subject: 'رمز الدخول - بنك الديون',
        text: `رمز التحقق الخاص بك هو: ${otp}\nينتهي الرمز خلال 5 دقائق. لا تشاركه مع أي شخص.`,
        html: `<div dir="rtl" style="font-family:Arial;background:#07142f;color:#fff;padding:28px;border-radius:16px"><h2>بنك الديون</h2><p>رمز التحقق الخاص بك:</p><div style="font-size:32px;letter-spacing:8px;color:#e8b84d;font-weight:bold">${otp}</div><p>ينتهي خلال 5 دقائق. لا تشاركه مع أي شخص.</p></div>`
      });
      await ref.set({ codeHash: codeHash(email, otp), expiresAt: Timestamp.fromMillis(now + 5 * 60_000), lastSentAt: Timestamp.fromMillis(now), attempts: 0 });
      return res.status(200).json({ ok: true, message: 'تم إرسال رمز التحقق إلى بريدك' });
    }
    if (action === 'verify') {
      if (!/^\d{6}$/.test(code)) return res.status(400).json({ ok: false, message: 'رمز التحقق يجب أن يتكون من 6 أرقام' });
      const snap = await ref.get();
      if (!snap.exists) return res.status(400).json({ ok: false, message: 'اطلب رمز تحقق جديداً' });
      const data = snap.data();
      if (data.expiresAt.toMillis() < Date.now()) { await ref.delete(); return res.status(400).json({ ok: false, message: 'انتهت صلاحية الرمز، اطلب رمزاً جديداً' }); }
      if ((data.attempts || 0) >= 5) { await ref.delete(); return res.status(429).json({ ok: false, message: 'تم تجاوز عدد المحاولات، اطلب رمزاً جديداً' }); }
      const expected = Buffer.from(data.codeHash, 'hex');
      const actual = Buffer.from(codeHash(email, code), 'hex');
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        await ref.update({ attempts: (data.attempts || 0) + 1 });
        return res.status(400).json({ ok: false, message: 'رمز التحقق غير صحيح' });
      }
      await ref.delete();
      return res.status(200).json({ ok: true, message: 'تم التحقق من البريد بنجاح' });
    }
    return res.status(400).json({ ok: false, message: 'طلب غير معروف' });
  } catch (err) {
    console.error('emailOtp error', err);
    return res.status(500).json({ ok: false, message: 'حدث خطأ في خدمة البريد' });
  }
});
