import { useState } from 'react';
import { fmtPhone, telHref } from '../lib/format';
import type { Student } from '../lib/types';
import { parentHelloText, parentsListText, waHref, waNumber } from '../lib/whatsapp';
import { CopyFallbackModal, Modal } from '../ui/Modal';
import { copyToClipboard, useToast } from '../ui/Toast';

/** Call / WhatsApp / copy for one parent. */
function ContactActions({ st, course, compact }: { st: Student; course: string; compact?: boolean }) {
  const toast = useToast();
  const [fallback, setFallback] = useState<string | null>(null);
  const phone = fmtPhone(st.phone);
  if (!st.phone) return <span className="muted small">אין טלפון</span>;
  return (
    <span className="pc-act">
      <a className={`btn ${compact ? 'ghost' : 'pri'} sm tel`} href={telHref(st.phone)} dir="ltr">
        {compact ? phone : `התקשרות · ${phone}`}
      </a>
      {waNumber(st.phone) && (
        <a
          className="wa"
          href={waHref(st.phone, parentHelloText(st.mother, course))}
          target="_blank"
          rel="noopener noreferrer"
          title={`הודעה בוואטסאפ ל${st.mother || 'הורים'}`}
        >
          וואטסאפ
        </a>
      )}
      {!compact && (
        <button
          className="ghost sm"
          onClick={async () => {
            if (await copyToClipboard(phone)) toast('המספר הועתק');
            else setFallback(phone);
          }}
        >
          העתקת המספר
        </button>
      )}
      {fallback && <CopyFallbackModal text={fallback} onClose={() => setFallback(null)} />}
    </span>
  );
}

/** One student's parent: opened from the student's row. */
export function ParentModal({ st, course, onClose }: { st: Student; course: string; onClose: () => void }) {
  return (
    <Modal title={`ההורים של ${st.name}`} onClose={onClose}>
      <div className="pc-one" data-testid="parent-contact">
        {st.mother && (
          <p>
            <span className="muted">הורה:</span> <b>{st.mother}</b>
          </p>
        )}
        <ContactActions st={st} course={course} />
      </div>
      <div className="row end">
        <button className="ghost" onClick={onClose}>
          סגירה
        </button>
      </div>
    </Modal>
  );
}

/** Every parent in the course, for the date being marked. */
export function ParentsListModal({
  students,
  course,
  onClose,
}: {
  students: Student[];
  course: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const [fallback, setFallback] = useState<string | null>(null);
  const missing = students.filter((s) => !s.phone).length;
  return (
    <Modal title={`טלפונים של ההורים · ${course}`} onClose={onClose}>
      <ul className="pc-list" data-testid="parents-list">
        {students.map((s, i) => (
          <li key={i}>
            <div>
              <b>{s.name}</b>
              {s.mother && <span className="muted small"> · {s.mother}</span>}
            </div>
            <ContactActions st={s} course={course} compact />
          </li>
        ))}
      </ul>
      {missing > 0 && (
        <p className="small muted">
          ל-{missing} {missing === 1 ? 'תלמיד/ה' : 'תלמידים'} אין מספר. המנהל/ת יכול/ה להוסיף בכרטיס התלמיד/ה.
        </p>
      )}
      <div className="row end">
        <button
          className="ghost"
          onClick={async () => {
            const text = parentsListText(course, students);
            if (await copyToClipboard(text)) toast('הרשימה הועתקה');
            else setFallback(text);
          }}
        >
          העתקת הרשימה
        </button>
        <button className="ghost" onClick={onClose}>
          סגירה
        </button>
      </div>
      {fallback && <CopyFallbackModal text={fallback} onClose={() => setFallback(null)} />}
    </Modal>
  );
}
