import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Конфиденциальность — Вместе",
  description: "Какие данные хранит приложение «Вместе» и кто их видит.",
};

const ISSUES = "https://github.com/Zaladdin/Vmeste/issues";

/** Public page: Google asks for it before anyone may sign in through Google. */
export default function PrivacyPage() {
  return (
    <main className="app-access">
      <article className="app-access-card privacy">
        <span className="app-access-brand">вместе</span>
        <h1>Конфиденциальность</h1>
        <p>
          «Вместе» — приложение, в котором друзья ведут общий план поездки.
          Здесь описано, какие данные оно хранит, зачем и кто их видит.
          Обновлено 26 декабря 2026 года.
        </p>

        <h2>Вход через Google и Яндекс</h2>
        <p>
          Мы получаем только адрес почты, имя, ссылку на фото профиля (от
          Google) и номер вашего аккаунта в этом сервисе. Они нужны, чтобы
          создать аккаунт и узнавать вас при следующем входе. Доступа к письмам,
          контактам, файлам и паролю приложение не получает и не просит.
        </p>
        <p>
          Данные Google и Яндекса не продаются, не используются для рекламы и не
          передаются для обучения моделей искусственного интеллекта.
        </p>

        <h2>Что хранится</h2>
        <ul>
          <li>
            <strong>Аккаунт:</strong> почта, имя и сведения о входе.
          </li>
          <li>
            <strong>Поездки:</strong> даты, города, билеты, жильё, планы,
            расходы, участники и заметки о них.
          </li>
          <li>
            <strong>Документы</strong> остаются в браузере вашего устройства. На
            сервер попадают только файлы, которыми вы сами поделились с
            участниками поездки или которые отправили на распознавание.
          </li>
          <li>
            <strong>Местоположение</strong> — только если вы сами включили
            показ, и только последнее место, без истории перемещений. Показ
            заканчивается сам через выбранное время, выключить его можно раньше.
          </li>
        </ul>

        <h2>Кто видит данные</h2>
        <p>
          Участники общей поездки видят её план, общие расходы, файлы, которыми
          с ними поделились, и место тех, кто включил показ. Остальные
          пользователи ваших поездок не видят. Владелец приложения управляет
          базой данных и технически может получить к ней доступ, чтобы
          обслуживать приложение.
        </p>

        <h2>Какие сервисы участвуют</h2>
        <ul>
          <li>Supabase — вход, база данных и хранение файлов.</li>
          <li>GitHub Pages — размещение сайта.</li>
          <li>
            OpenStreetMap и Photon — карта и поиск мест: они получают ваш
            IP-адрес, просматриваемый участок карты и текст поиска.
          </li>
          <li>
            OpenAI — распознавание билетов: получает только документы, которые
            вы отправили на распознавание.
          </li>
        </ul>
        <p>Рекламы и сервисов аналитики в приложении нет.</p>

        <h2>Удаление данных</h2>
        <p>
          Поездки, расходы и документы можно удалить в самом приложении. Отметка
          об удалённой поездке хранится до 90 дней, чтобы она исчезла и на
          других ваших устройствах. Чтобы удалить аккаунт со всеми данными,
          напишите на адрес поддержки, указанный на экране входа Google, или{" "}
          <a href={ISSUES}>на странице проекта</a>. Страница проекта открыта
          всем: не указывайте там личные данные.
        </p>
        <p>
          Отключить доступ приложения к аккаунту Google можно в{" "}
          <a href="https://myaccount.google.com/connections">
            настройках Google
          </a>
          .
        </p>

        <section lang="en">
          <h2>In short (English)</h2>
          <p>
            Vmeste is a shared trip planner. From Google we receive only your
            name, email address, profile picture link and account ID, and use
            them solely to create your account and sign you in. We store them in
            Supabase. We do not sell this data, use it for advertising or use it
            to train AI models. To delete your account and data, write to the
            support address shown on the Google sign-in screen.
          </p>
        </section>

        <p>
          <Link href="/">Открыть приложение</Link>
        </p>
      </article>
    </main>
  );
}
