'use client';

/**
 * The last resort: a throw in the root layout itself, which means no shell and
 * no fonts loaded. It has to render its own <html> and <body>, and cannot use
 * the design tokens, because the stylesheet may be exactly what failed.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          background: '#fbfbfe',
          color: '#0d1220',
        }}
      >
        <div style={{ maxWidth: '26rem', padding: '2rem', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>
            agent-os failed to start
          </h1>
          <p style={{ marginTop: '0.75rem', fontSize: '0.875rem', lineHeight: 1.6, opacity: 0.7 }}>
            The application shell itself errored, so nothing could be rendered.
          </p>
          {error.digest ? (
            <p style={{ marginTop: '0.75rem', fontSize: '0.75rem', opacity: 0.55 }}>
              digest: {error.digest}
            </p>
          ) : null}
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: '1.5rem',
              padding: '0.55rem 1.1rem',
              fontSize: '0.875rem',
              fontWeight: 500,
              color: '#fff',
              background: '#5b4fe9',
              border: 0,
              borderRadius: '0.5rem',
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
