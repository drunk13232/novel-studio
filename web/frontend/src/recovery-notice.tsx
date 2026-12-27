import type {Content} from './api';
import {t} from './i18n';
import type {RecoveryCopy, RecoveryReview} from './recovery-copies';

export type ReviewProps = {
  review: RecoveryReview;
  busy: boolean;
  onChoose: (choice: RecoveryCopy | null) => void;
};

export function RecoveryNotice({review, file, busy, onChoose, onPreview}: ReviewProps & {file:Content; onPreview:()=>void}) {
  const first = review.copies[0];
  const multiple = review.copies.length > 1;
  return <div className="studio-notice recovery-choice" role="status">
    <span>{multiple ? t('navigation:twoRecoveryDrafts') : t('navigation:unsavedRecoveryCopyFound')}
      {review.copies.some(copy => copy.etag !== file.etag) && t('navigation:originalUpdatedCompareAndMergeSuffix')}
    </span>
    <button type="button" disabled={busy} onClick={onPreview}>{t('navigation:previewRecovery')}</button>
    {!multiple && <>
      <button type="button" disabled={busy || !file.editable || file.line_ending==='MIXED'} onClick={() => onChoose(first)}>{t('navigation:restoreToEditor')}</button>
      <button type="button" disabled={busy} onClick={() => onChoose(null)}>{t('navigation:keepDiskVersion')}</button>
    </>}
  </div>;
}
