# خريطة روابط جيت هب

صفحة واحدة فيها كل صفحات ومشاريع جيت هب بتاعتنا: تبويب **خريطة ذهنية** وتبويب **جدول**، مع بحث فوري وفلتر بالمجموعة والحالة وترتيب بأي عمود.

- الصفحة: https://nxeg.github.io/github-map-k9w3m/
- البيانات: [`data.json`](data.json) — هو المصدر الوحيد للصفحة.
- الفحص التلقائي: GitHub Action يومي (`scripts/verify.mjs`) بيفحص كل رابط، بيكتشف أي صفحة Pages جديدة، وبيفحص الاكتمال.

## القاعدة

**مفيش لينك بيتكتب من الذاكرة.** كل رابط لازم يرجّع HTTP 200 قبل ما يدخل `data.json`. اللي مش شغّال بيتكتب في `rejected` بسببه، والصفحة بتعرضه في تبويب «روابط مرفوضة».

## الاكتمال: مفيش صفحة حيّة تفضل بره الخريطة

الفحص بيمشي على كل ريبوهات الحسابات الأربعة (`NxEG`, `barqstudio-labs`, `ahmedashour3039`, `Offer24`)، ولكل ريبو عليه Pages بيجرّب صفحته:

- **صفحة حيّة (200) ومش على الخريطة** → بتتضاف فورًا لـ`data.json` في مجموعة `new`، وبتظهر على الصفحة نفسها في تنبيه فوق، ومعاها تحذير في تشغيل الـAction.
- **صفحة حيّة ومش عارفين نتأكد** (GitHub API وقع أو اتحدّ من الطلبات) → الفحص بيفشل بكود ٣، لأننا مش نقدر نشهد إن الخريطة كاملة.
- **ريبو عليه Pages بس الصفحة مش شغالة** → مبيتضافش، وبيتسجل في تقرير التشغيل.

يعني الخريطة مبتقولش إنها كاملة غير لما كل صفحة Pages حيّة على الحسابات تكون عليها.

### التصنيف

أي صفحة جديدة بتدخل مجموعة `new` لحد ما تتصنّف. التصنيف بيتكتب في [`scripts/classify.json`](scripts/classify.json) (المفتاح = الرابط بالحروف الصغيرة)، والفحص بيطبّقه من أول تشغيل:

```json
{
 "items": {
  "https://nxeg.github.io/example/": {
   "group": "apps", "ar": "الاسم بالعربي", "en": "Name",
   "desc": "وصف في سطر", "status": "live", "lang": "ar"
  }
 }
}
```

المجموعات: `sites`, `apps`, `indexes`, `reports`, `reference`, `portfolio`, `inprogress`, `archive`, `new`.

## إزاي تضيف رابط جديد بإيدك

```bash
node scripts/add.mjs --url https://nxeg.github.io/example/ \
  --group sites --ar "الاسم بالعربي" --en "Name" --desc "وصف في سطر" \
  --repo https://github.com/NxEG/example
git add data.json && git commit -m "add: الاسم" && git push
```

السكربت بيفحص الرابط الأول: لو مش 200 بيرفض الإضافة ويقول الكود.

## إعادة الفحص يدويًا

```bash
node scripts/verify.mjs                 # فحص + اكتشاف + فحص اكتمال (بيضيف الجديد في مجموعة new)
node scripts/verify.mjs --no-auto-add   # يكتشف ويقول بس، من غير ما يضيف — ده اللي بيثبت إن الفحص بيفشل
node scripts/verify.mjs --no-discover   # فحص الروابط بس
```

أكواد الخروج: `0` تمام · `2` فيه صفحة حيّة مش على الخريطة · `3` الاكتشاف مشتغلش.

## الحقول في data.json

| الحقل | معناه |
| --- | --- |
| `ar` / `en` | الاسم بالعربي والإنجليزي |
| `group` | المجموعة (مفتاح من `groups`) |
| `desc` | وصف في سطر |
| `url` | الرابط المتحقق منه |
| `status` | `live` · `protected` · `placeholder` · `redirect` · `archive` · `broken` · `new` |
| `http` | كود آخر فحص |
| `repo` | ريبو جيت هب لو معروف |
| `updated` | آخر تحديث للريبو |
| `checked_at` | وقت آخر فحص للرابط |
| `completeness` | ملخص فحص الاكتمال: صفحات حيّة / على الخريطة / ناقصة |

`data.pending.json` بقى تقرير مراجعة (مش مصدر للصفحة): فيه الصفحات غير المصنّفة، والناقصة، وأخطاء الـAPI.

## النشر

GitHub Pages من فرع `main` وجذر الريبو، بدون أي مكتبات خارجية (HTML + CSS + JS عادي). الصفحة `noindex`.

لو `git push` مش متاح (زي بيئة الوكلاء اللي الـ remote فيها مُدار)، ارفع التعديل بـ GitHub Contents API:

1. `GET /repos/NxEG/github-map-k9w3m/contents/data.json` وخُد `sha`.
2. `PUT` على نفس المسار بـ `{message, content: base64, sha, branch: "main"}`.

التوكن موجود في الـ vault باسم «GitHub deploy token (ahmedashour3020)» (صلاحية repo + workflow).
