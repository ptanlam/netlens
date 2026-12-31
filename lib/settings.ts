/** The settings sections. Shared by the server page (which redirects to the first one) and
 *  the client rail — so it can't live in either, or the other can't import it. */

export const SETTINGS_SECTIONS = [
  {
    href: "/settings/appearance",
    label: "Appearance",
    // Light and dark are the picker in the header, not a setting here.
    hint: "The look and the sidebar, on this device",
  },
  {
    href: "/settings/streak",
    label: "Investing streak",
    hint: "How much you aim to invest each month",
  },
  {
    href: "/settings/ai-summary",
    label: "AI summary",
    hint: "When it's written, and questions that shape it",
  },
  {
    href: "/settings/price-refresh",
    label: "Price refresh",
    hint: "When the server re-quotes prices",
  },
  {
    href: "/settings/price-sources",
    label: "Price sources",
    hint: "Where live prices come from",
  },
] as const;
