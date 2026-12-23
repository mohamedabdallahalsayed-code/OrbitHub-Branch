# دليل اختبار OrbitHub Branch

الدليل ده على الهيكل الحالي: TypeScript يبني خطة التنظيف، وC++ يفحص أمان الفرع والعمليات قبل إرجاع الخطة.

## 1. بناء الملفات وتشغيل الاختبارات

على Windows، من `backend/orbithub-branch`:

```powershell
.\cpp\build.bat
.\cpp\run-demo.bat
```

المتوقع من المثال الآمن هو `OK`. على Linux أو macOS استخدم `sh cpp/build.sh`.

بعدها من مجلد `ts`:

```powershell
npm.cmd run build
npm.cmd test
```

الاختبارات تغطي قواعد الحماية، تخطيط العمليات، الروابط، `.gitignore`، GitHub mock، وتشغيل بوابة C++ الحقيقية.

## 2. تتبع المعمارية

1. `PlanService` يقرأ الفرع وشجرة الملفات من GitHub.
2. `PlannerCore.ts` يقرر النقل والحذف والتحديث، ويطلب المحتوى الناقص برد `needs_files`.
3. `LinkRewriter.ts` و`GitignoreGenerator.ts` يتعاملان مع الروابط وأنماط التجاهل.
4. `TypeScriptCoreClient` يرسل اسم الفرع والعمليات إلى `NativeGuardClient`.
5. `cpp/src/main.cpp` يقرأ الطلب، و`BranchRules` و`ChangeRules` يفحصان الفرع والعمليات.
6. عند موافقة المستخدم، `GitDataBranchService` ينشئ commit على فرع `orbithub/*` ويفتح Pull Request.

ملفات C++ الثلاثة فقط:

| الملف | ما تلاحظه فيه |
| --- | --- |
| `cpp/src/main.cpp` | قراءة الطلب واستدعاء الفحوصات وطباعة النتيجة. |
| `cpp/src/BranchRules.hpp` | فحص أسماء الفروع والمسارات والملفات الحساسة. |
| `cpp/src/ChangeRules.hpp` | فحص العمليات ومنع المسارات المكررة. |

الطلب الداخلي من TypeScript بسيط: اسم الفرع، هل العملية force، عدد العمليات، وبعدها سطر لكل عملية يحتوي النوع والمسار والمسار القديم عند النقل وعلامة الحساسية. يرد C++ بـ`OK` أو بكود خطأ وحالة HTTP ورسالة.

## 3. إعداد Preview على GitHub

انسخ `ts/.env.example` إلى `ts/.env`، وضع إعدادات GitHub App المطلوبة. لازم يكون التطبيق مثبتًا على المستودع ومعه صلاحيات قراءة Contents وفتح Pull Requests.

من `ts`:

```powershell
npm.cmd run cli -- owner repo
```

الأمر يعرض preview ويقرأ بيانات GitHub. قبل التنفيذ راجع العمليات؛ لا تشغّل `--execute` على مستودع حقيقي إلا إذا كنت تقصد فتح Pull Request فعلًا. اختبارات التنفيذ والـ rollback تستخدم GitHub mock.

## 4. حدود الفحص

- `main` و`master` محميان. التغييرات تذهب إلى `orbithub/*` ولا تستخدم force update.
- `.github/` و`.git/` وملفات الأسرار محمية.
- حذف `.env` من الفرع لا يحذفه من تاريخ Git؛ المفاتيح الموجودة فيه تحتاج إلى إلغاء.
- لا تُعاد كتابة الروابط داخل ملفات Markdown المنقولة. كما لا يتم فحص HTML `srcset` أو CSS `url()`.
- فحص الروابط محدود بـ50 ملفًا، و512 KB لكل ملف، و8 MB إجمالًا.
- الـ API لا يحتوي على تسجيل دخول أو صلاحيات مستخدمين؛ يحتاج طبقة مصادقة قبل النشر.
