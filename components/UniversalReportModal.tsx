'use client';

import React, { useMemo, useState } from 'react';
import { Flag, Loader2, ShieldAlert, X } from 'lucide-react';
import { ReportKind } from '@/lib/chat-types';
import { submitChatReport } from '@/lib/chat-service';
import { toUserFriendlyError } from '@/lib/error-messages';
import { useLanguage } from '@/components/LanguageProvider';

interface UniversalReportModalProps {
  reportType: ReportKind;
  allowTypeSwitch?: boolean;
  reporterUid: string;
  reporterName?: string;
  chatId?: string;
  messageId?: string;
  roomId?: string;
  reportedUid?: string;
  reportedName?: string;
  fileId?: string;
  targetLabel?: string;
  evidenceExcerpt?: string;
  onClose: () => void;
  onSubmitted?: () => void;
}

export function UniversalReportModal({
  reportType: initialType,
  allowTypeSwitch = false,
  reporterUid,
  reporterName,
  chatId,
  messageId,
  roomId,
  reportedUid,
  reportedName,
  fileId,
  targetLabel,
  evidenceExcerpt,
  onClose,
  onSubmitted,
}: UniversalReportModalProps) {
  const { dict } = useLanguage();
  const [reportType, setReportType] = useState<ReportKind>(initialType);

  const reasonsForType = useMemo(() => {
    const r = dict.reports;
    if (reportType === 'room') {
      return [
        r.reasonRoomCheating,
        r.reasonSpam,
        r.reasonOffensive,
        r.reasonBugOrAbuse,
      ];
    }
    if (reportType === 'file') {
      return [
        r.reasonUnsafeFile,
        r.reasonInappropriateContent,
        r.reasonCopyrightOrFraud,
        r.reasonOther,
      ];
    }
    if (reportType === 'user') {
      return [
        r.reasonHarassment,
        r.reasonImpersonation,
        r.reasonSpam,
        r.reasonOther,
      ];
    }
    if (reportType === 'other') {
      return [
        r.reasonBugOrAbuse,
        r.reasonFraudOrSecurity,
        r.reasonOffensive,
        r.reasonOther,
      ];
    }
    return [
      r.reasonSpam,
      r.reasonOffensive,
      r.reasonHarassment,
      r.reasonInappropriateContent,
      r.reasonOther,
    ];
  }, [reportType, dict.reports]);

  const [reason, setReason] = useState<string>(reasonsForType[0] || '');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleTypeChange = (nextType: ReportKind) => {
    setReportType(nextType);
    if (nextType === 'room') setReason(dict.reports.reasonRoomCheating);
    else if (nextType === 'file') setReason(dict.reports.reasonUnsafeFile);
    else if (nextType === 'user') setReason(dict.reports.reasonHarassment);
    else if (nextType === 'other') setReason(dict.reports.reasonBugOrAbuse);
    else setReason(dict.reports.reasonSpam);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await submitChatReport({
        reportType,
        reporterUid,
        reporterName,
        chatId,
        messageId,
        roomId,
        reportedUid,
        reportedName,
        fileId,
        targetLabel,
        evidenceExcerpt,
        reason: reason || dict.reports.reasonOther,
        details,
      });
      onSubmitted?.();
      onClose();
    } catch (err) {
      setErrorMsg(
        toUserFriendlyError(err, dict.reports.submitError)
      );
    } finally {
      setSubmitting(false);
    }
  };

  const typeLabelMap: Record<ReportKind, string> = {
    message: dict.reports.typeMessage,
    file: dict.reports.typeFile,
    user: dict.reports.typeUser,
    room: dict.reports.typeRoom,
    other: dict.reports.typeOther,
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-[#0B0F19] border border-red-500/35 rounded-2xl overflow-hidden shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-white/10 bg-[#05070B] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Flag className="w-4 h-4 text-red-400 shrink-0" />
            <h3 className="text-sm font-bold text-white truncate">
              {dict.reports.modalTitle}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.common.close}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 max-h-[80dvh] overflow-y-auto">
          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/10 flex items-start gap-2.5 text-xs">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-white">
                {typeLabelMap[reportType]}
                {targetLabel ? ` · ${targetLabel}` : ''}
              </p>
              {reportedName && (
                <p className="text-slate-400 truncate">
                  {dict.reports.reportedTargetPrefix} {reportedName}
                </p>
              )}
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {dict.reports.adminReviewNotice}
              </p>
            </div>
          </div>

          {allowTypeSwitch && (
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-300">
                {dict.reports.categoryLabel}
              </label>
              <select
                value={reportType}
                onChange={(e) => handleTypeChange(e.target.value as ReportKind)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#111726] border border-white/15 text-xs text-white focus:outline-none focus:border-red-400"
              >
                <option value="message">{dict.reports.typeMessage}</option>
                <option value="file">{dict.reports.typeFile}</option>
                <option value="user">{dict.reports.typeUser}</option>
                <option value="room">{dict.reports.typeRoom}</option>
                <option value="other">{dict.reports.typeOther}</option>
              </select>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-300">
              {dict.reports.reasonLabel}
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#111726] border border-white/15 text-xs text-white focus:outline-none focus:border-red-400"
            >
              {reasonsForType.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-300">
              {dict.reports.detailsLabel}
            </label>
            <textarea
              rows={3}
              maxLength={800}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={dict.reports.detailsPlaceholder}
              className="w-full px-3 py-2 rounded-xl bg-[#111726] border border-white/15 text-xs text-white focus:outline-none focus:border-red-400"
            />
          </div>

          {errorMsg && (
            <p className="text-xs text-red-300 bg-red-950/60 border border-red-500/35 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-white/10 bg-[#05070B] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white cursor-pointer"
          >
            {dict.common.cancel}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {dict.reports.submitBtn}
          </button>
        </div>
      </form>
    </div>
  );
}
