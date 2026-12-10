#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND="$ROOT/backend"
FUNCTIONS="$BACKEND/functions"
JAVA="$ROOT/app/src/main/java/com/bankdebts/app/MainActivity.java"

printf '\n===========================================\n'
printf '  إعداد خدمة البريد - بنك الديون\n'
printf '===========================================\n\n'
command -v node >/dev/null 2>&1 || { echo 'يلزم تثبيت Node.js 20 أو أحدث أولاً.'; exit 1; }
command -v npm >/dev/null 2>&1 || { echo 'npm غير موجود.'; exit 1; }
command -v firebase >/dev/null 2>&1 || { echo 'ثبّت Firebase CLI بالأمر: npm install -g firebase-tools'; exit 1; }

read -rp 'اكتب Firebase Project ID: ' PROJECT_ID
read -rp 'منطقة النشر (اضغط Enter لاستخدام us-central1): ' REGION
REGION="${REGION:-us-central1}"
read -rp 'SMTP Host (مثال smtp.gmail.com): ' SMTP_HOST
read -rp 'SMTP Port (عادة 587): ' SMTP_PORT
SMTP_PORT="${SMTP_PORT:-587}"
read -rp 'SMTP User (بريد الإرسال): ' SMTP_USER
read -rsp 'SMTP App Password (كلمة مرور تطبيق البريد): ' SMTP_PASS; echo
read -rp 'اسم المرسل (مثال بنك الديون <your@email.com>): ' MAIL_FROM
read -rsp 'اكتب مفتاح OTP سري طويل (20 حرفاً على الأقل): ' OTP_SECRET; echo

if [[ -z "$PROJECT_ID" || -z "$SMTP_HOST" || -z "$SMTP_USER" || -z "$SMTP_PASS" || -z "$MAIL_FROM" || ${#OTP_SECRET} -lt 20 ]]; then
  echo 'بيانات ناقصة أو المفتاح السري قصير. لم يتم النشر.'; exit 1
fi

cat > "$FUNCTIONS/.env.$PROJECT_ID" <<ENV
OTP_SECRET=$OTP_SECRET
SMTP_HOST=$SMTP_HOST
SMTP_PORT=$SMTP_PORT
SMTP_SECURE=false
SMTP_USER=$SMTP_USER
SMTP_PASS=$SMTP_PASS
MAIL_FROM=$MAIL_FROM
ENV
chmod 600 "$FUNCTIONS/.env.$PROJECT_ID"

cd "$ROOT"
echo '\nتسجيل الدخول إلى Firebase (قد يفتح المتصفح)...'
firebase login

echo '\nتثبيت مكتبات خدمة البريد...'
(cd "$FUNCTIONS" && npm install)

echo '\nنشر قواعد Firestore وخدمة البريد...'
firebase deploy --only firestore:rules,functions --project "$PROJECT_ID"

URL="https://${REGION}-${PROJECT_ID}.cloudfunctions.net"
python3 - "$JAVA" "$URL" <<'PY'
import pathlib, sys
p=pathlib.Path(sys.argv[1]); url=sys.argv[2]
s=p.read_text(encoding='utf-8')
old='https://YOUR_REGION-YOUR_PROJECT.cloudfunctions.net'
if old not in s:
    raise SystemExit('لم أجد سطر رابط الخدمة المتوقع في MainActivity.java؛ لم أعدّل الملف.')
p.write_text(s.replace(old, url), encoding='utf-8')
PY

echo '\n==========================================='
echo 'تم نشر خدمة البريد وربط رابطها داخل التطبيق.'
echo "رابط الخدمة: $URL/emailOtp"
echo 'الآن أعد استيراد/بناء تطبيق Android من مجلد المشروع.'
echo 'احتفظ بملف .env ولا ترسله لأي شخص.'
echo '==========================================='
