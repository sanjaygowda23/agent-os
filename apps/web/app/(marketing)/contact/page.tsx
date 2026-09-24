import type { Metadata } from 'next';

import { ContactForm } from './contact-form';

export const metadata: Metadata = {
  title: 'Contact',
  description: 'Report a bug, ask a question, or send a note about agent-os.',
};

export default function ContactPage() {
  return <ContactForm />;
}
