import { ImageResponse } from 'next/og';

/**
 * The picture a shared link unfurls into (WhatsApp, LinkedIn, X, Slack).
 *
 * The hero, flattened: the headline on graphite beside the run stack, with the
 * gated plate in orange. Drawn with flat shapes because the image renderer
 * has no 3D; the plates are offset to keep the depth of the real thing.
 * Colours are literal: this image is outside the page's themes.
 */
/*
 * Edge, not Node: on Windows the Node build of the image renderer resolves its
 * bundled font through a malformed file URL and every request fails with
 * ERR_INVALID_URL. The edge build loads the font as a module and works on
 * every platform.
 */
export const runtime = 'edge';

export const alt = 'agent-os: agents that ask before they act';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const INK = '#0f1211';
const PAPER = '#ebede8';
const SIGNAL = '#ff5a14';

const PLATES = [
  'run_started',
  'model call',
  'web_search',
  'knowledge_search',
  'model call',
];

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          background: INK,
          color: PAPER,
          padding: '64px 72px',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ width: 22, height: 22, background: SIGNAL }} />
            <div style={{ fontSize: 30, fontWeight: 600 }}>agent-os</div>
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              marginTop: 'auto',
              fontSize: 84,
              fontWeight: 700,
              lineHeight: 0.98,
              letterSpacing: '-0.04em',
            }}
          >
            <div>Agents that ask</div>
            <div>before they act.</div>
          </div>
          <div style={{ marginTop: 28, fontSize: 28, color: '#a3a8a1', maxWidth: 560 }}>
            Every step streamed and priced. Anything that writes waits for you.
          </div>
        </div>

        <div style={{ display: 'flex', position: 'relative', width: 420 }}>
          {PLATES.map((label, index) => (
            <div
              key={index}
              style={{
                position: 'absolute',
                left: 20 + index * 10,
                top: 420 - index * 58,
                width: 340,
                height: 46,
                display: 'flex',
                alignItems: 'center',
                padding: '0 18px',
                background: '#1b201e',
                borderTop: '2px solid #c9ccc5',
                color: '#c9ccc5',
                fontSize: 20,
              }}
            >
              {label}
            </div>
          ))}
          <div
            style={{
              position: 'absolute',
              left: 70,
              top: 80,
              width: 340,
              height: 70,
              display: 'flex',
              alignItems: 'center',
              padding: '0 20px',
              background: SIGNAL,
              borderTop: '3px solid #ffc49a',
              color: INK,
              fontSize: 24,
              fontWeight: 600,
              boxShadow: `0 0 80px 10px ${SIGNAL}66`,
            }}
          >
            create_artifact · waiting
          </div>
        </div>
      </div>
    ),
    size,
  );
}
