# Учёба

Веб-приложение для iPhone: задания с dl.nure.ua с процентом выполнения по предметам, письма из Gmail и личные заметки.
Открывается с экрана «Домой», как обычное приложение, без Claude.

## 1. Включить GitHub Pages (один раз)

Репозиторий → **Settings → Pages** → Source: **Deploy from a branch** → Branch: **main**, папка **/ (root)** → Save.
Через минуту приложение откроется по адресу `https://ВАШ-ЛОГИН.github.io/ИМЯ-РЕПОЗИТОРИЯ/`.

## 2. Установить на iPhone

1. Откройте этот адрес в **Safari** (именно в Safari).
2. Нажмите «Поделиться» → **«На экран „Домой“»** → «Добавить».
3. Дальше открывайте «Учёбу» иконкой с рабочего стола.

## 3. Подключить dl.nure.ua

Во вкладке **Аккаунты** нажмите «Открыть dl.nure.ua», войдите через Google, скопируйте ключ
**Moodle mobile web service** со страницы «Ключи безопасности» и вставьте в приложение.
Если такого ключа нет, один раз войдите в официальное приложение **Moodle** из App Store (адрес сайта `dl.nure.ua`) — ключ появится.

Если страница ключей пустая (сайт пускает только по QR-коду), откройте в приложении «Аккаунты» → «Ключа на странице нет»:
там описано, как на компьютере в Chrome взять ссылку `moodlemobile://token=…`, которую сайт выдаёт приложению Moodle.
Приложение «Учёба» само достанет из неё ключ.

## 4. Подключить Gmail (один раз, ~10 минут, лучше с компьютера)

Google разрешает читать почту только приложениям со своим «ключом» — Client ID. Он бесплатный, делается один раз.
Везде входите под **той почтой Gmail, которую хотите читать в приложении**.

**Шаг 1. Создать проект.**
Откройте https://console.cloud.google.com/projectcreate → Project name: `Ucheba` → **Create**.
Дождитесь уведомления и убедитесь, что вверху слева выбран проект **Ucheba**.

**Шаг 2. Включить Gmail API.**
Откройте https://console.cloud.google.com/apis/library/gmail.googleapis.com → **Enable** (Включить).

**Шаг 3. Настроить экран входа.**
Откройте https://console.cloud.google.com/auth/overview → **Get started**:
- App name: `Учёба`, User support email: ваша почта → Next;
- Audience: **External** → Next;
- Contact information: ваша почта → Next;
- поставьте галочку согласия → **Continue** → **Create**.

**Шаг 4. Добавить себя в тестировщики.**
Откройте https://console.cloud.google.com/auth/audience → в блоке **Test users** нажмите **+ Add users** →
впишите свою почту Gmail → **Save**. (Статус «Testing» менять не нужно.)

**Шаг 5. Разрешить чтение почты.**
Откройте https://console.cloud.google.com/auth/scopes → **Add or remove scopes** →
внизу в поле «Manually add scopes» вставьте `https://www.googleapis.com/auth/gmail.readonly` →
**Add to table** → **Update** → внизу страницы **Save**.

**Шаг 6. Создать Client ID.**
Откройте https://console.cloud.google.com/auth/clients/create:
- Application type: **Web application**, Name: `Учёба`;
- **Authorized JavaScript origins** → + Add URI → `https://oipokolh-debug.github.io`
- **Authorized redirect URIs** → + Add URI → `https://oipokolh-debug.github.io/ucheba/` (с косой чертой в конце);
- **Create**. Появится окно с **Client ID** вида `123…-abc….apps.googleusercontent.com` — скопируйте его.
  (Client secret не нужен.)

**Шаг 7. Вставить в приложение.**
В «Учёбе» откройте вкладку **Аккаунты** → «Настройка входа через Google» → вставьте Client ID в поле → нажмите **Войти через Google**.
Google покажет «Google hasn't verified this app» — это нормально, приложение ваше: нажмите **Continue** (или «Дополнительно» → «Перейти»),
затем разрешите доступ к почте.

Если Google пишет **Error 400: redirect_uri_mismatch** — в шаге 6 адрес указан не так: он должен быть ровно `https://oipokolh-debug.github.io/ucheba/`.
Если пишет **Error 403: access_denied** — вы не добавили эту почту в Test users (шаг 4).
Новые настройки в Google иногда начинают работать через 5–10 минут.

«Сменить почту» и «Выйти» — во вкладке **Аккаунты**. Другую почту тоже нужно добавить в Test users (шаг 4).

## Где хранятся данные

Только на телефоне (в памяти Safari для этого сайта). Ключи от Moodle и Google никуда не отправляются, кроме самих dl.nure.ua и Google.
Резервную копию заданий и заметок можно скопировать во вкладке «Аккаунты».

## Расписание

Вкладка «Расписание» показывает пары вашей группы с cist.nure.ua: полное название предмета, тип занятия, преподавателя и время.
Сайт расписания не разрешает загружать данные прямо из браузера, поэтому их раз в 4 часа скачивает GitHub Actions
(`.github/workflows/schedule.yml`, скрипт `tools/fetch_schedule.py`) и кладёт в папку `schedule/`.

Группа определяется автоматически по профилю и группам на dl.nure.ua, а если не получилось — выбирается вручную.
Чтобы добавить другую группу, допишите её название строкой в `schedule/groups.txt`.
