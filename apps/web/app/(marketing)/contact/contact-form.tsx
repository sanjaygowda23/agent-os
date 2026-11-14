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
      <section className="mx-auto grid max-w-[92rem] gap-x-8 gap-y-8 px-5 pb-16 pt-16 sm:px-8 sm:pt-24 lg:grid-cols-12">
        <h1 className="display-2 lg:col-span-7" data-reveal>
          Get in touch.
        </h1>
        <p
          className="max-w-md text-lg leading-relaxed lg:col-span-4 lg:col-start-9 lg:pt-3"
          data-reveal
          style={{ ['--d' as string]: '80ms' }}
        >
          Bugs, questions and ideas are all welcome. For anything about the code, GitHub is the
          fastest route: it is where the answer will end up anyway.
        </p>
      </section>

      <section className="bg-surface">
        <div className="mx-auto grid max-w-[92rem] gap-x-8 gap-y-16 px-5 py-20 sm:px-8 sm:py-28 lg:grid-cols-12">
          {/* Form */}
          <div className="rounded-lg bg-card p-6 sm:p-10 lg:col-span-7" data-reveal>
            <h2 className="text-2xl font-semibold tracking-[-0.02em]">Send a message</h2>
            <p className="mt-2 text-base leading-relaxed text-muted-foreground">
              This opens your own mail app with the message ready to send. Nothing is submitted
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
                <div className="rounded-lg bg-warning-subtle px-4 py-3.5">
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
          <aside
            className="space-y-10 lg:col-span-4 lg:col-start-9 lg:pt-10"
            data-reveal
            style={{ ['--d' as string]: '120ms' }}
          >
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
      className="group flex gap-4"
    >
      <Icon className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-xl font-semibold tracking-[-0.015em]">
          {title}
          <ExternalLink
            className="size-3.5 text-muted-foreground opacity-0 transition-opacity duration-200 group-hover:opacity-100"
            aria-hidden
          />
        </span>
        <span className="mt-1 block break-words text-base leading-relaxed text-muted-foreground">
          {body}
        </span>
        <span className="mt-2 inline-block text-base font-medium underline-offset-4 group-hover:underline">
          {cta} →
        </span>
      </span>
    </a>
  );
}
