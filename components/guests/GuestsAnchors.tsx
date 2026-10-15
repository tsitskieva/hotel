/**
 * Быстрые якоря страницы «Гостям». Одна горизонтальная строка без переноса: на узком экране прокручивается
 * вбок (полоса прокрутки скрыта, но прокрутка работает пальцем, колесом и с клавиатуры — ссылки достижимы Tab),
 * не закреплена (не sticky). Ссылки только на секции, которые реально показаны (их список готовит
 * lib/guestsPage.ts). Плавность прокрутки и отступ под закреплённую шапку — глобальные
 * (`scroll-behavior` с учётом prefers-reduced-motion и `scroll-padding-top` в app/globals.css).
 */
export function GuestsAnchors({ anchors }: { anchors: { id: string; label: string }[] }) {
  if (anchors.length === 0) return null;
  return (
    <nav aria-label="Разделы страницы" className="mt-5 md:mt-6">
      <ul className="flex flex-nowrap gap-x-7 overflow-x-auto whitespace-nowrap border-b border-foreground/10 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {anchors.map((anchor) => (
          <li key={anchor.id} className="shrink-0">
            <a
              href={`#${anchor.id}`}
              className="block py-3 text-sm font-medium text-foreground/80 transition-colors hover:text-accent-deep
                focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            >
              {anchor.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
