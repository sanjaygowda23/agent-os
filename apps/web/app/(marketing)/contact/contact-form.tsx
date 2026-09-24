'use client';

import { Bug, ExternalLink, Github, Mail, MessageSquare, Send } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { FieldHint, Label } from '@/components/ui/label';

const REPO = 'https://github.com/sanjaygowda23/agent-os';

/**
 * Contact.
 *
 * There is no contact endpoint on the API, and adding one would mean changing
 * the backend. So this form does not pretend to submit: it composes a
 * `mailto:` and hands it to the visitor's mail client, which is a real thing
 * that really works. A form that POSTs nowhere and then says "thanks, we'll be
 * in touch" is a lie told in HTML.
 *
 * Set NEXT_PUBLIC_CONTACT_EMAIL to route it somewhere real. Until then the
 * GitHub links below are the working channels, and the form says so.
 */
const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL ?? '';

const TOPICS = [
  { value: 'question', label: 'A question about how it works' },
  { value: 'bug', label: 'Something is broken' },
  { value: 'feature', label: 'An idea or a request' },
  { value: 'other', label: 'Something else' },
];

export function ContactForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('question');
  const [message, setMessage] = useState('');

  const topicLabel = TOPICS.find((entry) => entry.value === topic)?.label ?? topic;

  const mailto = () => {
    const subject = `[agent-os] ${topicLabel}`;
    const body = [
      `From: ${name || '(no name given)'}`,
      `Reply to: ${email || '(none)'}`,
      '',
      message,
    ].join('\n');
    return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const ready = Boolean(message.trim()) && Boolean(CONTACT_EMAIL);

  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <div className="aurora opacity-50" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-5 pb-14 pt-20">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            Contact
          </p>
          <h1 className="mt-3 text-[40px] font-semibold leading-[1.1] tracking-[-0.032em]">
            Get in touch
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-muted-foreground">
            Bugs, questions and ideas are all welcome. For anything about the code, GitHub is the
            fastest route — it is where the answer will end up anyway.
          </p>
        </div>
      </section>

      <section>
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-16 lg:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Form */}
          <div>
            <h2 className="text-[20px] font-semibold tracking-[-0.02em]">Send a message</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              This opens your own mail app with the message ready to send — nothing is submitted
              from this page.
            </p>

            <form
              className="mt-7 space-y-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (ready) window.location.href = mailto();
              }}
            >
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="contact-name">Name</Label>
                  <Input
                    id="contact-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Ada Lovelace"
                    autoComplete="name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="contact-email">Your email</Label>
                  <Input
                    id="contact-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@company.com"
                    autoComplete="email"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="contact-topic">What is this about?</Label>
                <Select
                  id="contact-topic"
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                >
                  {TOPICS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="contact-message">Message</Label>
                <Textarea
                  id="contact-message"
                  rows={7}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="What happened, what you expected, and anything from the run timeline that looked wrong."
                />
                <FieldHint>
                  If it is about a run, the run id and the failing step help more than anything
                  else.
                </FieldHint>
              </div>

              {CONTACT_EMAIL ? (
                <Button type="submit" size="lg" disabled={!ready}>
                  <Send />
                  Open in mail app
                </Button>
              ) : (
                <div className="rounded-xl border border-warning/30 bg-warning-subtle px-4 py-3.5">
                  <p className="text-sm font-medium text-warning">No inbox is configured yet</p>
                  <p className="mt-1 text-xs leading-relaxed text-warning">
                    Set <code className="font-mono">NEXT_PUBLIC_CONTACT_EMAIL</code> to enable this
                    form. Until then, please use the GitHub links — they work today.
                  </p>
                </div>
              )}
            </form>
          </div>

          {/* Channels */}
          <aside className="space-y-3 lg:pt-1">
            <Channel
              icon={Bug}
              title="Report a bug"
              body="Open an issue with what you did and what happened."
              href={`${REPO}/issues/new`}
              cta="New issue"
            />
            <Channel
              icon={MessageSquare}
              title="Ask a question"
              body="Discussions, for anything that is not a defect."
              href={`${REPO}/discussions`}
              cta="Discussions"
            />
            <Channel
              icon={Github}
              title="Read the source"
              body="Architecture notes, the runtime walkthrough and every decision record."
              href={REPO}
              cta="Repository"
            />
            {CONTACT_EMAIL ? (
              <Channel
                icon={Mail}
                title="Email"
                body={CONTACT_EMAIL}
                href={`mailto:${CONTACT_EMAIL}`}
                cta="Write"
              />
            ) : null}
          </aside>
        </div>
      </section>
    </>
  );
}

function Channel({
  icon: Icon,
  title,
  body,
  href,
  cta,
}: {
  icon: typeof Bug;
  title: string;
  body: string;
  href: string;
  cta: string;
}) {
  return (
    <a
      href={href}
      target={href.startsWith('mailto:') ? undefined : '_blank'}
      rel="noreferrer"
      className="group flex gap-3.5 rounded-xl border border-border bg-card p-4 shadow-subtle transition-all duration-150 ease-out hover:-translate-y-px hover:border-border-strong hover:shadow-elevated"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-subtle text-primary">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {title}
          <ExternalLink
            className="size-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
            aria-hidden
          />
        </span>
        <span className="mt-0.5 block break-words text-xs leading-relaxed text-muted-foreground">
          {body}
        </span>
        <span className="mt-2 inline-block text-xs font-medium text-primary">{cta} →</span>
      </span>
    </a>
  );
}
