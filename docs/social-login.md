# Вход через Google и Яндекс

Кнопки появляются в приложении сами, как только вход включён в Supabase: менять код и публиковать сайт заново не нужно. Секреты (Client Secret) вставляйте только в Supabase. В код, GitHub и чат их передавать нельзя.

Адрес возврата для обоих сервисов: `https://YOUR_PROJECT.supabase.co/auth/v1/callback`. Вместо `YOUR_PROJECT` — часть адреса вашего проекта (Project URL в Supabase).

Сначала проверьте в Supabase: Authentication → URL Configuration. Site URL — `https://zaladdin.github.io/Vmeste/`, этот же адрес должен быть и в Redirect URLs.

## Почему не приходят письма о регистрации

Встроенная почта Supabase отправляет письма только участникам команды проекта и не больше двух в час. Остальным письма не доходят. Вход через Google и Яндекс писем не требует. Чтобы заработала и регистрация по почте, нужен свой SMTP: Authentication → Emails → SMTP Settings.

## Google

1. Откройте https://console.cloud.google.com/auth/overview и создайте проект, например «Вместе». Заполните название приложения и контактную почту, аудитория — **External**.
2. **Clients** → **Create client** → **Web application**.
   - Authorized JavaScript origins: `https://zaladdin.github.io`.
   - Authorized redirect URIs: адрес возврата (см. выше).
3. Скопируйте **Client ID** и **Client Secret**.
4. **Branding** → заполните и сохраните, иначе кнопка публикации не нажимается:
   - Application home page: `https://zaladdin.github.io/Vmeste/`
   - Application privacy policy link: `https://zaladdin.github.io/Vmeste/privacy/`
   - Authorized domains: `zaladdin.github.io` и `YOUR_PROJECT.supabase.co`
   - Developer contact information: ваша почта. Логотип не загружайте: с ним Google потребует отдельную проверку.
5. **Audience** → **Publish app**. В режиме Testing войдут только люди из списка тестировщиков.
6. Supabase → Authentication → Sign In / Providers → **Google**: включите, вставьте Client ID и Client Secret, сохраните.

## Яндекс

Яндекс называет поля не так, как ждёт Supabase, поэтому между ними стоит маленькая функция `yandex-userinfo`. Она ничего не хранит и не требует ключей.

1. Откройте https://oauth.yandex.ru/client/new/id/ и создайте приложение для авторизации пользователей.
   - Платформа — **Веб-сервисы**, Redirect URI — адрес возврата (см. выше).
   - Доступ к данным: **Адрес электронной почты** и **Логин, имя и фамилия, пол**.
   - Скопируйте **ClientID** и **Client secret**.
2. Supabase → Edge Functions → создайте функцию через редактор, имя строго `yandex-userinfo`. Замените весь код содержимым файла [index.ts](../supabase/functions/yandex-userinfo/index.ts) и опубликуйте.
3. В настройках этой функции выключите проверку JWT (**Verify JWT**). Это нужно, потому что приходит токен Яндекса, а не Supabase; данных приложения функция не касается.
4. Supabase → Authentication → Sign In / Providers → Custom OAuth Providers → **New Provider**, способ **Manual configuration (OAuth2)**:

   | Поле              | Значение                                                        |
   | ----------------- | --------------------------------------------------------------- |
   | Identifier        | `custom:yandex`                                                 |
   | Client ID, Secret | из шага 1                                                       |
   | Authorization URL | `https://oauth.yandex.ru/authorize`                             |
   | Token URL         | `https://oauth.yandex.ru/token`                                 |
   | UserInfo URL      | `https://YOUR_PROJECT.supabase.co/functions/v1/yandex-userinfo` |

   Если форма спрашивает Scopes, оставьте пустым: Яндекс сам даст доступы из шага 1. Вход без почты (Email optional) не включайте.

## Как это работает для людей

- Адрес Google или Яндекса совпадает с уже созданным аккаунтом — откроется он же, вместе с поездками. Адрес другой — будет новый аккаунт. Сравнивается весь адрес: `ivan@ya.ru` и `ivan@yandex.ru` считаются разными.
- Если регистрация по почте не была подтверждена письмом, вход через Google с тем же адресом подтвердит аккаунт, а прежний пароль перестанет действовать.
- Через Яндекс входят с адресом Яндекс Почты. Чужие адреса (например, Gmail), привязанные к Яндексу, функция не передаёт: иначе по ним можно было бы попасть в чужой аккаунт.
- Обработчик документов на компьютере (`worker:login`) по-прежнему входит по почте и паролю. Если аккаунт создан через Google или Яндекс, пароля у него нет.
