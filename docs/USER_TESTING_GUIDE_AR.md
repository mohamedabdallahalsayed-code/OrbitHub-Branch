# دليل تجربة OrbitHub Branch بنفسك

الدليل ده معمول علشان تشغّل المشروع وتتأكد منه خطوة خطوة. كل الأوامر مكتوبة لـ **PowerShell** على Windows.

> **تحذير مهم قبل أي حاجة:** الـ API **مفيهوش أي تسجيل دخول (authentication)**. أي حد يقدر يوصل له يقدر يفتح أو يمسح فروع `orbithub/*` في أي repository متثبت عليه الـ GitHub App، ويقرأ السجل. شغّله على جهازك بس (`127.0.0.1`)، ومتعملوش deploy، ومتفتحوش بـ tunnel (زي ngrok).

## المحتويات

1. [المطلوب تثبيته](#1-المطلوب-تثبيته)
2. [التجربة الأولى: محرك C++](#2-التجربة-الأولى-محرك-c)
3. [التجربة الثانية: طبقة TypeScript والـ API](#3-التجربة-الثانية-طبقة-typescript-والـ-api)
4. [التجربة الثالثة: Preview على GitHub حقيقي](#4-التجربة-الثالثة-preview-على-github-حقيقي)
5. [التجربة الرابعة: Execute وفتح Pull Request](#5-التجربة-الرابعة-execute-وفتح-pull-request)
6. [التجربة الخامسة: Rollback](#6-التجربة-الخامسة-rollback)
7. [اختبارات الأمان](#7-اختبارات-الأمان)
8. [ملخص: إيه اللي متأكدين منه](#8-ملخص-إيه-اللي-متأكدين-منه)
9. [حل المشاكل الشائعة](#9-حل-المشاكل-الشائعة)

## 1. المطلوب تثبيته

| الأداة | ليه | الإصدار |
| --- | --- | --- |
| Git | تنزيل المشروع وعمل repository للتجربة | أي إصدار حديث |
| g++ بيدعم C++17 | بناء محرك C++ | اتجرب على 14.2.0 (MSYS2 UCRT64) |
| Node.js (ومعاه npm) | تشغيل TypeScript | `22.12` أو أحدث من فرع 22، أو `24` وأعلى. اتجرب على Node `24.15.0` و npm `11.12.1` |
| حساب GitHub | تجارب GitHub الحقيقية فقط | المجاني كفاية |
| PostgreSQL | **اختياري**، لحفظ السجل بشكل دائم | لم يتم تجربته |

كل الأدوات دي مجانية.

**تثبيت g++:**
1. نزّل MSYS2 من `https://www.msys2.org` وثبته في المسار الافتراضي `C:\msys64`.
2. افتح برنامج **MSYS2 UCRT64** من قائمة Start واكتب:

```bash
pacman -S mingw-w64-ucrt-x86_64-gcc
```

ملف `build.bat` بيضيف `C:\msys64\ucrt64\bin` للـ `PATH` لوحده، فمش محتاج تعدل حاجة.

**Node.js:** نزّل إصدار LTS من `https://nodejs.org`.

**تنزيل المشروع** (المستودع خاص، فلازم تكون مسجل دخول بحسابك):

```powershell
git clone https://github.com/mohamedabdallahalsayed-code/OrbitHub-Branch.git
```

```powershell
cd OrbitHub-Branch
```

## 2. التجربة الأولى: محرك C++

محرك C++ بيستقبل وصف الملفات بصيغة JSON ويرجّع **خطة**. مبيلمسش GitHub ولا الملفات الحقيقية.

### 2.1 البناء

```powershell
.\cpp\build.bat
```

البناء الناجح بيطلع `cpp\bin\branch.exe` ويشغّل الاختبارات، وآخر سطر لازم يكون:

```text
29 of 29 tests passed
```

على Linux أو macOS استخدم `sh cpp/build.sh` (اتجرب بـ Git Bash على Windows فقط).

### 2.2 تشغيل المثال

```powershell
.\cpp\run-demo.bat
```

الناتج الفعلي:

```text
Repository : demo-user/messy-project
New branch : orbithub/cleanup-20261124-k3x9a2b7   (from main, untouched)
Can run    : yes

Changes
  move    logo.png  ->  assets/logo.png
  move    report.pdf  ->  docs/report.pdf
  move    notes.md  ->  docs/notes.md
  delete  .env
  delete  debug.log
  update  README.md
  create  .gitignore

Suggestions (never done automatically)
  keep_in_place: index.ts
  keep_in_place: utils.ts
  keep_in_place: server.ts
  suggest_move: index.ts utils.ts server.ts

WARNING: Check the relative links inside docs/notes.md: they are not rewritten.

WARNING: A .env file was committed. Deleting it does not remove it from git history: revoke every key inside it. / ...
```

لو العربي ظهر مقلوب أو متقطع في الـ terminal فده من الـ console نفسه، مش من البيانات.

### 2.3 افهم النتيجة

المثال موجود في `cpp\examples\messy-repo.json`. فيه `tree` (قائمة الملفات) و `files` (محتوى `README.md`).

| العملية | معناها | في المثال |
| --- | --- | --- |
| `move` | نقل ملف من غير تغيير محتواه | الصور إلى `assets/` والمستندات إلى `docs/` |
| `delete` | حذف ملف مؤقت أو ملف `.env` | `debug.log` و `.env` |
| `update` | تعديل محتوى ملف موجود | روابط `README.md` |
| `create` | إنشاء ملف ناقص | `.gitignore` |

لاحظ كمان إن:
- ملفات الكود (`index.ts`...) **مش بتتنقل**، بس بتظهر كاقتراح.
- `.github/workflows/ci.yml` اتساب زي ما هو.

علشان تشوف الخطة كاملة بصيغة JSON (ومنها المحتوى القديم والجديد لـ `README.md`):

```powershell
.\cpp\bin\branch.exe cpp\examples\messy-repo.json --json
```

### 2.4 جرّب repository من عندك

اعمل ملف `my-repo.json`:

```powershell
@'
{
  "owner": "me",
  "repo": "my-test",
  "baseBranch": "main",
  "baseSha": "abc1234",
  "tree": [
    { "path": "photo.jpg", "type": "blob", "sha": "a1" },
    { "path": "main.py", "type": "blob", "sha": "a2" },
    { "path": "old.log", "type": "blob", "sha": "a3" }
  ]
}
'@ | Set-Content -Encoding ascii my-repo.json
```

```powershell
.\cpp\bin\branch.exe my-repo.json
```

المتوقع: `move photo.jpg -> assets/photo.jpg`، و `delete old.log`، و `create README.md`، و `create .gitignore`، و `main.py` يظهر كـ `keep_in_place`.

لو ضفت `README.md` للـ `tree` من غير ما تبعت محتواه، البرنامج هيطلب الملف بدل ما يخمّن:

```text
Send the content of these files in "files" and run again:
  README.md
```

### 2.5 اتأكد إن الـ dry-run مبيغيرش حاجة

الـ dry-run بينفذ العمليات على نسخة في الذاكرة اسمها `RepoTree` فقط. تأكد إن ملف المدخل متغيرش:

```powershell
Get-FileHash my-repo.json
```

```powershell
.\cpp\bin\branch.exe my-repo.json
```

```powershell
Get-FileHash my-repo.json
```

الـ hash قبل وبعد لازم يكون واحد. ومفيش أي فولدر `assets` هيتعمل على جهازك.

## 3. التجربة الثانية: طبقة TypeScript والـ API

### 3.1 التثبيت والاختبارات

لازم تكون بنيت C++ الأول (خطوة 2.1)، وإلا اختبارات الربط هتتعمل لها skip.

```powershell
cd ts
```

```powershell
npm ci
```

```powershell
npm test
```

المتوقع: `Tests  54 passed (54)`. اختبارات GitHub كلها **mock** (محاكاة)، لكن محرك C++ فيها حقيقي.

```powershell
npm run build
```

`build` هنا معناه **type check** فقط (`tsc --noEmit`). مبيطلعش ملفات JavaScript، لأن التشغيل بيتم بـ `tsx`. لو مطلعش أي error يبقى ناجح.

الأوامر الموجودة في `package.json` هي: `build` و `test` و `cli` و `api`.

### 3.2 تشغيل الـ API محلياً

محتاج إعدادات الـ GitHub App (خطوة 4.1 و 4.2). من غيرها أي طلب هيرجّع `CONFIGURATION_ERROR` برسالة بتقولك الناقص إيه.

```powershell
npm run api
```

المتوقع:

```text
OrbitHub Branch API on http://127.0.0.1:3000 (local use only)
```

سيب النافذة دي شغالة وافتح نافذة PowerShell تانية. لتغيير الـ port حط `PORT=3001` في `ts\.env`.

### 3.3 الـ routes

| Route | Method | الحقول |
| --- | --- | --- |
| `/api/branch/preview` | POST | `owner`, `repo`, `baseBranch?` |
| `/api/branch/execute` | POST | `owner`, `repo`, `expectedBaseSha`, `baseBranch?`, `exclude?`, `actorId?` |
| `/api/branch/rollback` | POST | `owner`, `repo`, `branchName` |
| `/api/branch/logs` | GET | `limit?` من 1 إلى 100 |

### 3.4 تجربة الأخطاء

دي طلبات آمنة، مبتكتبش أي حاجة. جهّز دالة صغيرة تعرض الرد حتى لو error:

```powershell
function Send-Branch($path, $body) { try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api/branch/$path" -ContentType 'application/json' -Body $body | ConvertTo-Json -Depth 8 } catch { $_.ErrorDetails.Message } }
```

اسم غير صالح:

```powershell
Send-Branch preview '{"owner":"..","repo":"x"}'
```

```text
{"error":{"code":"VALIDATION_ERROR","message":"Invalid input: owner: owner is invalid"}}
```

محاولة مسح `main`:

```powershell
Send-Branch rollback '{"owner":"me","repo":"x","branchName":"main"}'
```

```text
{"error":{"code":"PROTECTED_BRANCH","message":"Branch \"main\" is not allowed. ..."}}
```

execute من غير `expectedBaseSha` بيترفض بـ `VALIDATION_ERROR`، و JSON مكسور بيرجّع `Body is not valid JSON`.

السجل:

```powershell
Invoke-RestMethod http://127.0.0.1:3000/api/branch/logs
```

### 3.5 التأكد إن TypeScript بيكلم C++

في `preview` الناجح، TypeScript بيشغّل `cpp\bin\branch.exe` ويبعت له JSON على stdin. الرد اللي فيه `operations` و `proposedBranchName` جاي من C++. تقدر تتأكد إنك لو غيرت اسم `branch.exe` مؤقتاً، الـ preview هيرجّع `CORE_UNAVAILABLE`. رجّع الاسم بعدها.

شكل الطلب اللي رايح لـ C++:

```json
{
  "action": "plan",
  "owner": "me", "repo": "orbithub-sandbox",
  "baseBranch": "main", "baseSha": "<commit sha>",
  "uniqueId": "<10 hex chars>", "now": 1796000000,
  "truncated": false,
  "tree": [ { "path": "logo.png", "mode": "100644", "type": "blob", "sha": "<sha>", "size": 68 } ],
  "files": {},
  "options": { "exclude": [] }
}
```

والرد واحد من تلاتة: `ok` أو `needs_files` أو `error`.

## 4. التجربة الثالثة: Preview على GitHub حقيقي

الـ preview **قراءة فقط**.

### 4.1 إعداد الـ GitHub App

لو عندك الـ App ومعاك ملف الـ private key، استخدمهم. لو لأ، اعمل واحد:

1. من GitHub: **Settings** ثم **Developer settings** ثم **GitHub Apps** ثم **New GitHub App**.
2. اكتب اسم وأي Homepage URL، وشيل علامة **Active** من Webhook.
3. في **Repository permissions**: خلي **Contents** = `Read and write` و **Pull requests** = `Read and write`. متضيفش حاجة تانية.
4. بعد الإنشاء اكتب الـ **App ID**، واضغط **Generate a private key** واحفظ ملف `.pem` **بره فولدر المشروع** أو داخل `ts` باسم `private-key.pem` (الملف متجاهل في `.gitignore`).
5. من صفحة الـ App: **Install App** ثم **Only select repositories** واختار repository التجربة **فقط**.

كل token المشروع بيطلبه بيكون محدود بـ repository واحد وبالصلاحيتين دول بس. ملحوظة: حتى الـ preview بيطلب token فيه `write`، لكنه مبينفذش أي كتابة.

### 4.2 الإعدادات

```powershell
Copy-Item .env.example .env
```

افتح `ts\.env` واكتب:

```text
GITHUB_APP_ID=<رقم الـ App>
GITHUB_PRIVATE_KEY_PATH=<مسار ملف الـ pem>
```

متبعتش الملف ده ولا الـ `.pem` لأي حد، ومتعملهمش commit. اتأكد:

```powershell
git status --short
```

لازم `.env` و `.pem` **ميظهروش**.

### 4.3 اعمل الـ preview

اعمل repository التجربة الأول (خطوة 5.1) وبعدين:

```powershell
npm run cli -- <your-username> orbithub-sandbox
```

هتشوف السطر اللي فيه `base main @ <sha>` وجدول العمليات والـ `Summary` والـ `SUGGESTION` والـ `WARNING` وفي الآخر:

```text
Preview only. Add --execute to open a pull request.
```

أو من الـ API (بيرجع الخطة كاملة بصيغة JSON):

```powershell
Send-Branch preview '{"owner":"<your-username>","repo":"orbithub-sandbox"}'
```

**الملفات المحمية أو المتجاهلة:** أي ملف جوه `.github/` مش هيظهر في العمليات. ملفات زي `.env.example` بتفضل. ملفات الأسرار (`.pem`, `.key`...) محتواها مبيتقراش.

### 4.4 اتأكد إن مفيش كتابة حصلت

اعمل الأمر ده قبل وبعد الـ preview. الناتج لازم يكون متطابق، ومفيش أي فرع `orbithub/` جديد:

```powershell
git ls-remote https://github.com/<your-username>/orbithub-sandbox.git
```

## 5. التجربة الرابعة: Execute وفتح Pull Request

> **جرّب على repository تجربة جديد وفاضي فقط.** ممنوع تجرب على المشروع الأساسي، أو repositories الجامعة أو الفريق أو أي حد تاني، أو أي حاجة شغالة فعلياً.

### 5.1 اعمل repository التجربة

1. من GitHub اضغط **New repository**، الاسم `orbithub-sandbox`، اختار **Private**، ومتضيفش README ولا `.gitignore` ولا license.
2. ثبّت الـ GitHub App عليه بس (خطوة 4.1 رقم 5).
3. في فولدر **بره** مشروع OrbitHub:

```powershell
mkdir orbithub-sandbox; cd orbithub-sandbox; git init -b main; mkdir web
```

```powershell
Set-Content -Encoding ascii README.md "# Sandbox`n`n![Logo](./logo.png)`n`nRead the [report](report.pdf)."
Set-Content -Encoding ascii web\index.html '<img src="../logo.png">'
[IO.File]::WriteAllBytes("$PWD\logo.png", [Convert]::FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="))
Set-Content -Encoding ascii report.pdf "sample document"
Set-Content -Encoding ascii notes.md "notes"
Set-Content -Encoding ascii index.js "console.log('hi')"
Set-Content -Encoding ascii debug.log "log line"
Set-Content -Encoding ascii temp.tmp "temp"
Set-Content -Encoding ascii .env "FAKE_KEY=not-a-real-secret"
Set-Content -Encoding ascii .env.example "FAKE_KEY="
```

القيمة اللي في `.env` وهمية. **متحطش أي سر حقيقي.**

```powershell
git add -f -A; git commit -m "messy sample"; git remote add origin https://github.com/<your-username>/orbithub-sandbox.git; git push -u origin main
```

### 5.2 Preview وراجع الخطة

من فولدر `ts`:

```powershell
npm run cli -- <your-username> orbithub-sandbox
```

المتوقع:

| العملية | الملفات |
| --- | --- |
| `move` | `logo.png`, `report.pdf`, `notes.md` |
| `delete` | `.env`, `debug.log`, `temp.tmp` |
| `update` | `README.md`, `web/index.html` |
| `create` | `.gitignore` |
| اقتراح بس | `index.js` |
| متتلمسش | `.env.example` |

### 5.3 التنفيذ

فيه طريقتين:

**أ) من الـ API (الأفضل)**، لأنك بتبعت الـ `baseSha` اللي راجعته بالظبط:

```powershell
Send-Branch execute '{"owner":"<your-username>","repo":"orbithub-sandbox","expectedBaseSha":"<baseSha من الـ preview>"}'
```

الرد الناجح فيه: `branchName`, `commitSha`, `prNumber`, `prUrl`, `audited`.

لو عايز تشيل عملية من الخطة ابعت مفتاحها، مثلاً `"exclude":["move:docs/notes.md"]`.

**ب) من الـ CLI:**

```powershell
npm run cli -- <your-username> orbithub-sandbox --execute
```

انتبه: الـ CLI **مبيسألش تأكيد**، وبيعمل خطة جديدة من الحالة الحالية وينفذها فوراً. فلو حد غيّر الـ repository بعد الـ preview بتاعك، التغيير هيدخل في الخطة.

### 5.4 اتأكد من النتيجة

من فولدر `orbithub-sandbox`:

```powershell
git fetch origin
```

```powershell
git branch -r
```

لازم تلاقي `origin/orbithub/cleanup-<التاريخ>-<id>`.

```powershell
git log --oneline origin/main..origin/<branchName>
```

commit واحد: `chore(orbithub): organize repository structure`.

```powershell
git ls-tree -r --name-only origin/<branchName>
```

```powershell
git diff --stat origin/main origin/<branchName>
```

```powershell
git ls-tree -r --name-only origin/main
```

- الأمر الأخير لازم يطلع **نفس الملفات الأصلية**: `main` متغيرش.
- افتح `prUrl` في المتصفح: هتلاقي Pull Request فيه جدول بالتغييرات وأسبابها.

### 5.5 حالات الفشل المتوقعة

| الحالة | الرد |
| --- | --- |
| ضفت commit على `main` بعد الـ preview ثم execute بالـ sha القديم | `409 BASE_CHANGED` |
| مفيش حاجة تتغير | `409 PLAN_NOT_EXECUTABLE` |
| الـ App مش متثبت على الـ repository أو صلاحياته ناقصة | `502 GITHUB_API_ERROR` عند `getInstallationToken` |
| الـ repository فاضي من غير commits | `502 GITHUB_API_ERROR` |
| فتح الـ PR فشل بعد إنشاء الفرع | المشروع بيحاول يمسح الفرع ويرجّع `502` |

علشان تجرب `BASE_CHANGED`: اعمل preview، وبعدين عدّل أي ملف على `main` من موقع GitHub، وبعدين execute بالـ `expectedBaseSha` القديم.

## 6. التجربة الخامسة: Rollback

### 6.1 بيشتغل إزاي

الـ rollback معناه **مسح فرع التنظيف**، مش revert لـ `main`. قبل المسح بيتأكد من:

1. اسم الفرع بيبدأ بـ `orbithub/cleanup-`.
2. آخر commit في الفرع ليه parent واحد، ورسالته فيها سطر `OrbitHub-Tree: <sha>` مطابق للـ tree بتاعه. يعني مفيش شغل اتضاف فوقه.
3. الـ Pull Request **مش متعمله merge**.

### 6.2 التجارب (على repository التجربة فقط)

**نجاح:** بعد execute مباشرة:

```powershell
npm run cli -- <your-username> orbithub-sandbox --rollback <branchName>
```

المتوقع `Deleted branch ...`، و `git ls-remote` مبقاش فيه الفرع. GitHub بيقفل الـ PR المرتبط بالفرع.

**رفض بسبب commit خارجي:** اعمل execute تاني (الـ `.gitignore` وغيره هيتعملوا في فرع جديد)، وبعدين من موقع GitHub عدّل أي ملف **على فرع التنظيف**، وبعدين rollback. المتوقع: `ROLLBACK_NOT_POSSIBLE`، والفرع يفضل موجود.

**رفض بعد الـ merge:** اعمل merge للـ PR من الموقع وبعدين rollback. المتوقع `ROLLBACK_NOT_POSSIBLE`. لو GitHub مسح الفرع تلقائياً بعد الـ merge هتشوف `GITHUB_API_ERROR` لأن الفرع مبقاش موجود. للرجوع بعد الـ merge استخدم زرار **Revert** في GitHub.

**فشل GitHub API:** اعمل rollback لفرع مش موجود، مثلاً `orbithub/cleanup-20000101-none00`. المتوقع `GITHUB_API_ERROR` عند `getRef`، ومفيش حاجة بتتمسح.

### 6.3 حدود الـ rollback

- لو حد عمل push في اللحظة بين الفحص والمسح، مش هيتكشف (GitHub مفيهوش مسح مشروط).
- فروع اتعملت بنسخة قديمة من المشروع (من غير سطر `OrbitHub-Tree`) هيرفض يمسحها.
- من غير PostgreSQL، السجل في الذاكرة، فكل أمر CLI ليه سجل منفصل بيضيع لما يخلص.

## 7. اختبارات الأمان

جرّبها من فولدر المشروع الرئيسي. محرك C++ كفاية، ومش محتاج GitHub:

```powershell
function Test-Guard($json) { $json | Set-Content -Encoding ascii guard.json; .\cpp\bin\branch.exe guard.json --json }
```

| # | الفحص | الأمر | المتوقع |
| --- | --- | --- | --- |
| 1 | حماية `main` | `Test-Guard '{"action":"guard","targetBranch":"main","operations":[]}'` | `PROTECTED_BRANCH` |
| 2 | اسم فرع خارج `orbithub/` | `Test-Guard '{"action":"guard","targetBranch":"feature/x","operations":[]}'` | `PROTECTED_BRANCH` |
| 3 | `.github` | `Test-Guard '{"action":"guard","targetBranch":"orbithub/x","operations":[{"type":"create","path":".github/a.yml","content":""}]}'` | `PROTECTED_PATH` |
| 4 | `.git` | نفس السطر بـ `".git/config"` | `VALIDATION_ERROR` |
| 5 | Path traversal | نفس السطر بـ `"../x"` | `VALIDATION_ERROR` |
| 6 | Force update | `Test-Guard '{"action":"guard","targetBranch":"orbithub/x","force":true,"operations":[]}'` | `FORCE_NOT_ALLOWED` |
| 7 | مسارين مختلفين في حالة الحروف | `Test-Guard '{"action":"guard","targetBranch":"orbithub/x","operations":[{"type":"create","path":"A.md","content":""},{"type":"create","path":"a.md","content":""}]}'` | `VALIDATION_ERROR` |
| 8 | Preview قديم (stale) | خطوة 5.5 | `BASE_CHANGED` |
| 9 | تسريب token | `git status --short`، وراجع إن الأخطاء مفيهاش token | `.env` مش ظاهر، والـ tokens بتتمسح من رسائل أخطاء GitHub |
| 10 | طلبات غير مصرح بها | **مفيش حماية**. أي برنامج على جهازك يقدر يبعت للـ API | قيد معروف |

امسح `guard.json` بعد ما تخلص.

السيرفر المحلي بيرفض كمان أي `Host` غير `127.0.0.1` أو `localhost`، وأي POST من غير `Content-Type: application/json`، علشان صفحة ويب مفتوحة في المتصفح متقدرش تبعت له أوامر. ده **مش بديل** عن تسجيل الدخول.

## 8. ملخص: إيه اللي متأكدين منه

### ✅ اتحقق فعلياً

- بناء C++ واختباراته: **29 من 29**.
- type check لـ TypeScript، والاختبارات: **54 من 54**.
- مثال `run-demo.bat` بالناتج المكتوب فوق.
- **Preview على GitHub حقيقي** (قراءة فقط) من الـ CLI ومن الـ API، وكل الـ refs فضلت زي ما هي.
- ردود الأخطاء من السيرفر المحلي (400, 403, 405, 415).

### 🧪 اتجرب بـ mock فقط

- `execute`: إنشاء الـ blobs والـ tree والـ commit والفرع والـ PR.
- `rollback` بكل حالاته.
- إعادة المحاولة وقت الـ rate limit.
- الـ token المحدود بـ repository واحد (الـ preview الحقيقي أثبت إن طلبه بينجح).

### ❌ لم يتم التحقق

- أي كتابة حقيقية على GitHub (التجربتين 5 و 6 دول **إنت** اللي هتتحقق منهم).
- PostgreSQL على قاعدة بيانات حقيقية.
- بناء WebAssembly (`cpp/build-wasm.sh` موجود لكن لم يُشغَّل).
- التشغيل على Linux أو macOS.
- مصادقة المستخدمين: غير موجودة أصلاً.

## 9. حل المشاكل الشائعة

| المشكلة | الحل |
| --- | --- |
| `'g++' is not recognized` | ثبّت الـ compiler (قسم 1) واتأكد إنه في `C:\msys64\ucrt64\bin` |
| `.\build.bat` مش موجود | شغّله من فولدر المشروع: `.\cpp\build.bat` |
| `running scripts is disabled` مع `npm` | استخدم `npm.cmd` بدل `npm` |
| `CORE_UNAVAILABLE` | ابني C++ الأول، أو حط المسار في `BRANCH_CORE_PATH` |
| `CONFIGURATION_ERROR` | راجع `ts\.env`، والأوامر لازم تتشغل من جوه فولدر `ts` |
| `502 ... getInstallationToken` | الـ App مش متثبت على الـ repository، أو App ID / المفتاح غلط |
| `AUDIT_UNAVAILABLE` | `AUDIT_REQUIRED=true` أو `NODE_ENV=production` ومفيش PostgreSQL شغال |
| `EADDRINUSE` | الـ port مستخدم، حط `PORT=3001` |
| العربي متقطع في الـ terminal | عرض الـ console فقط، البيانات سليمة |
