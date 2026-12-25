# Чотири такти · Four Strokes

3D-симулятор двигунів для браузера й Android. Без реклами, без закритих розділів, без реєстрації.

**[Відкрити симулятор](https://riasj1dar.github.io/EngineSimulator/)** · [English below](#english)

![V8 у розрізі та його прилади](docs/images/cut.jpg)

## Що вміє

- **73 двигуни й конструктор власного.** Рядні, V, VR, W, X, опозитні, зіркоподібні та ротативні, двотактні, дизелі від легкових до суднових, Ванкель з одним–чотирма роторами, «Дельтик», аксіальний, тороїдальний, парова машина, Стірлінг, електромотор, шість реактивних і ракетний.
- **Чотири вигляди:** розріз, рентген, скло, зібраний. Окремо двигун можна розібрати на деталі.
- **Звук, який рахується, а не грається із запису.** Кожен спалах, довжина випускних труб, порядок запалювання, клапани, компресор і турбіна складаються в звук просто під час роботи.
- **Тюнінг, що змінює і вигляд, і звук, і потужність:** одна, дві чи чотири турбіни, компресор Рутса, відцентровий або компресор разом із турбіною; карбюратор, форсунки у впуску або прямий вприск; скидання наддуву з «пшшш» чи без клапана, зі «сту-ту-ту»; вихлоп, вали, ступінь стиску, розміри, обмежувач.
- **Прилади:** такти за порядком запалювання, тиск у циліндрі, температура й тиск уздовж реактивного двигуна, струм трьох фаз, замір потужності на стенді.
- **Газ фіксується дотиком**, тримати його не треба. Сповільнення до 1/100.

| Рентген | Турбо й тюнінг | Реактивний |
|---|---|---|
| ![V12 на рентгені](docs/images/xray.jpg) | ![Рядна четвірка з турбіною](docs/images/turbo.jpg) | ![Турбореактивний двигун і його прилади](docs/images/jet.jpg) |

Це навчальна модель: цифри близькі до справжніх двигунів такого типу, але не відтворюють конкретну заводську машину.

## Клавіші

`Пробіл` газ · `L` зафіксувати газ · `S` запуск · `1`–`4` вигляд · `P` пауза

## Запустити в себе

```
npm ci
npm run dev      # http://localhost:5173
npm test
npm run build    # готовий сайт у dist/
```

TypeScript, three.js, Vite, AudioWorklet. Усі моделі й звуки створює код: у проєкті немає жодного файлу моделі чи запису.

## English

A 3D engine simulator for the browser and Android. No ads, nothing locked, no sign-up. The interface is in Ukrainian and English (Sound tab → Language).

- **73 engines and a builder for your own:** in-line, V, VR, W, X, flat, radial and rotary aircraft engines, two-strokes, diesels from cars to ships, one- to four-rotor Wankels, the Deltic, swash-plate, toroidal, steam, Stirling, electric, six jets including a rocket.
- **Four views:** cutaway, X-ray, glass, assembled, plus an exploded view.
- **Sound is computed, not played back:** firing order, header lengths, valves, blower and turbo make it up while the engine runs.
- **Tuning changes the parts, the sound and the power:** turbos, Roots and centrifugal superchargers, carburettors, port or direct injection, blow-off valve or compressor flutter, exhaust, cams and more.
- **Gauges:** strokes in firing order, cylinder pressure, temperature and pressure along a jet, phase currents, a dyno pull.

This is an educational model: figures are close to real engines of each type but do not reproduce a particular product.

## Ліцензія · Licence

[MIT](LICENSE), автор RiasJiDar. Сторонні складники: [THIRD-PARTY.md](THIRD-PARTY.md).
