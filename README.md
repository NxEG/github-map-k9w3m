# خريطة روابط جيت هب

صفحة واحدة فيها كل صفحات ومشاريع جيت هب بتاعتنا: تبويب **خريطة ذهنية** وتبويب **جدول**، مع بحث فوري وفلتر بالمجموعة والحالة وترتيب بأي عمود.

- الصفحة: https://nxeg.github.io/github-map-k9w3m/
- البيانات: [`data.json`](data.json) — هو المصدر الوحيد للصفحة.
- الفحص التلقائي: GitHub Action يومي (`scripts/verify.mjs`) يعيد فحص كل رابط. أي صفحة جديدة تُكتشف تُحفظ في `data.pending.json` للمراجعة، ولا تُضاف تلقائيًا إلى بيانات الصفحة.

## القاعدة

**مفيش لينك بيتكتب من الذاكرة.** كل رابط لازم يرجّع HTTP 200 قبل ما يدخل `data.json`. اللي مش شغّال بيتكتب في `rejected` بسببه، والصفحة بتعرضه في تبويب «روابط مرفوضة».

## إزاي تضيف رابط جديد (أقل خطوات)

```bash
node scripts/add.mjs --url https://nxeg.github.io/example/ \
  --group sites --ar "الاسم بالعربي" --en "Name" --desc "وصف في سطر" \
  --repo https://github.com/NxEG/example
git add data.json && git commit -m "add: الاسم" && git push
```

السكربت بيفحص الرابط الأول: لو مش 200 بيرفض الإضافة ويقول الكود.

المجموعات المتاحة: `sites`, `apps`, `indexes`, `reports`, `reference`, `portfolio`, `inprogress`, `archive`, `new`.

## إعادة الفحص يدويًا

```bash
node scripts/verify.mjs            # يفحص كل الروابط ويضع الصفحات الجديدة في data.pending.json للمراجعة
node scripts/verify.mjs --no-discover
```

لو رابط كان شغّال ووقف، حالته بتبقى `broken` (متوقف) وبيظهر أحمر في الصفحة، ولما يرجع 200 بيرجع لحالته الأصلية.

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

## النشر

GitHub Pages من فرع `main` وجذر الريبو، بدون أي مكتبات خارجية (HTML + CSS + JS عادي).

لو `git push` مش متاح (زي بيئة الوكلاء اللي الـ remote فيها مُدار)، ارفع التعديل بـ GitHub Contents API:

1. `GET /repos/NxEG/github-map-k9w3m/contents/data.json` وخُد `sha`.
2. `PUT` على نفس المسار بـ `{message, content: base64, sha, branch: "main"}`.

التوكن موجود في الـ vault باسم «GitHub deploy token (ahmedashour3020)» (صلاحية repo + workflow).
