import { IconCheck, IconNitro, IconPalette, IconLayout } from "./Icons";

interface NitroJokePageProps {
  onOpenAppearance: () => void;
  onOpenProfile: () => void;
  onOpenDeclutter: () => void;
}

const FREE_PERKS = [
  {
    title: "Full Theme Studio & Custom CSS",
    desc: "Every color token, OLED pure black, wallpapers, blur, font scaling, and live CSS — $0/mo.",
  },
  {
    title: "Unlimited Local Profile Themes",
    desc: "Animated GIF banners, profile gradients, avatar borders, badges, and custom styling on any user — $0/mo.",
  },
  {
    title: "External & Animated Emojis",
    desc: "Send cross-server and animated emojis seamlessly via 48px masked CDN links — $0/mo.",
  },
  {
    title: "Zero Telemetry & Native Speed",
    desc: "No Electron bloat, no upsell modals, no tracking pings, and modular plugins you control — $0/mo.",
  },
];

export function NitroJokePage({
  onOpenAppearance,
  onOpenProfile,
  onOpenDeclutter,
}: NitroJokePageProps) {
  return (
    <section className="nitro-page" aria-label="Nitro">
      <div className="nitro-page-inner">
        <div className="nitro-badge-pill">
          <IconNitro size={15} />
          <span>DISCCLIENT NITRO</span>
        </div>

        <h1 className="nitro-headline">Just Kidding.</h1>

        <p className="nitro-subcopy">
          We don&apos;t lock basic colors, animated banners, external emojis, or
          a snappy 60fps desktop app behind a $9.99/month subscription.
          Everything here is already unlocked and yours to customize.
        </p>

        <div className="nitro-perk-grid">
          {FREE_PERKS.map((perk) => (
            <div className="nitro-perk-card" key={perk.title}>
              <div className="nitro-perk-head">
                <span className="nitro-perk-check" aria-hidden="true">
                  <IconCheck size={12} />
                </span>
                <strong>{perk.title}</strong>
              </div>
              <p>{perk.desc}</p>
            </div>
          ))}
        </div>

        <div className="nitro-cta-row">
          <button
            type="button"
            className="btn-cta nitro-primary-btn"
            onClick={onOpenAppearance}
          >
            <IconPalette size={16} />
            <span>Open Free Theme Studio &rarr;</span>
          </button>
          <button
            type="button"
            className="btn-subtle"
            onClick={onOpenProfile}
          >
            Customize Your Profile
          </button>
        </div>

        <p className="nitro-footnote">
          Want an even cleaner sidebar?{" "}
          <button
            type="button"
            className="discreet-link nitro-hide-link"
            onClick={onOpenDeclutter}
          >
            <IconLayout size={13} />
            <span>Hide this tab in Settings &rarr; Layout &amp; Declutter</span>
          </button>
        </p>
      </div>
    </section>
  );
}
