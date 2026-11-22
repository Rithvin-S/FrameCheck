import { supabase } from './supabaseClient.js';
import { approveMeetingMinutes } from './meetingMinutesService.js';
import {
  PDF_COLORS,
  PDF_LAYOUT,
  addReportPage,
  createFrameCheckPdfDoc,
  drawMetadataCard,
  drawReportBanner,
  drawRunningHeader,
  ensurePageSpace,
  formatReportTimestamp,
  sanitizePdfFilename,
  stampPageNumbersAndFooters,
  toPdfSafeText,
} from './pdfReportHelpers.js';

/**
 * Builds the complete jsPDF document for the Meeting Minutes (M.O.M.).
 *
 * @param {object} params
 * @param {object} params.batch
 * @param {object} params.call
 * @param {object} params.minutes
 * @returns {Promise<jsPDF>}
 */
export async function buildMeetingMinutesPdfDoc({ batch, call, minutes }) {
  const doc = await createFrameCheckPdfDoc();
  const { marginX, contentWidth, topStartY } = PDF_LAYOUT;

  const headerMeta = {
    reportLabel: 'Meeting Minutes (M.O.M.)',
    contextLabel: batch?.name || 'Batch Review',
  };

  const generatedAt = new Date();
  const generatedLabel = formatReportTimestamp(generatedAt);
  const callDateLabel = formatReportTimestamp(call?.createdAt || minutes?.createdAt || generatedAt);

  // 1. Initial Page Running Header
  drawRunningHeader(doc, headerMeta);

  // 2. Banner Header
  const bannerResult = drawReportBanner(doc, topStartY, {
    title: 'Review Call — Meeting Minutes',
    subtitle: `Official record of decisions, discussions, and action items for ${toPdfSafeText(batch?.name || 'Batch')}`,
  });
  let y = bannerResult.nextY + 4;

  // 3. Metadata Card
  const metaRows = [
    { label: 'Batch Name', value: batch?.name || 'Untitled Batch' },
    { label: 'Review Call ID', value: call?.id ? `${call.id.slice(0, 8)}...` : (minutes?.reviewCallId?.slice(0, 8) || '—') },
    { label: 'Call Host', value: call?.hostName || 'Host' },
    { label: 'Meeting Date', value: callDateLabel },
    { label: 'Minutes Status', value: (minutes?.status || 'draft').toUpperCase() },
    { label: 'Approved By', value: minutes?.approver?.display_name || (minutes?.status === 'approved' ? 'Call Host' : 'Pending Approval') },
  ];

  y = drawMetadataCard(doc, y, metaRows, headerMeta);
  y += 6;

  // Helper to draw section title
  function drawSectionHeading(title, count = null) {
    y = ensurePageSpace(doc, y, 16, headerMeta);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...PDF_COLORS.textPrimary);
    const label = count !== null ? `${title} (${count})` : title;
    doc.text(toPdfSafeText(label), marginX, y);

    // Accent line
    doc.setDrawColor(...PDF_COLORS.accent);
    doc.setLineWidth(0.8);
    doc.line(marginX, y + 2, marginX + 24, y + 2);

    y += 8;
  }

  // 4. Executive Overview
  drawSectionHeading('Executive Overview');
  const overviewText = minutes?.overview || 'No executive summary provided for this review call.';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_COLORS.textSecondary);

  const overviewLines = doc.splitTextToSize(toPdfSafeText(overviewText), contentWidth - 8);
  const overviewBoxHeight = overviewLines.length * 4.6 + 8;
  y = ensurePageSpace(doc, y, overviewBoxHeight + 4, headerMeta);

  doc.setFillColor(...PDF_COLORS.surfaceSubtle);
  doc.setDrawColor(...PDF_COLORS.border);
  doc.setLineWidth(0.3);
  doc.roundedRect(marginX, y, contentWidth, overviewBoxHeight, 2, 2, 'FD');

  doc.setTextColor(...PDF_COLORS.textPrimary);
  doc.text(overviewLines, marginX + 4, y + 5.5);
  y += overviewBoxHeight + 8;

  // 5. Action Items Table
  const actionItems = Array.isArray(minutes?.actionItems) ? minutes.actionItems : [];
  drawSectionHeading('Action Items', actionItems.length);

  if (actionItems.length === 0) {
    y = ensurePageSpace(doc, y, 14, headerMeta);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.textMuted);
    doc.text('No formal action items assigned during this review call.', marginX + 2, y);
    y += 8;
  } else {
    // Table Header
    y = ensurePageSpace(doc, y, 16, headerMeta);
    const colTaskW = contentWidth * 0.48;
    const colAssigneeW = contentWidth * 0.22;
    const colDeadlineW = contentWidth * 0.16;
    const colStatusW = contentWidth * 0.14;

    const colXTask = marginX + 2;
    const colXAssignee = colXTask + colTaskW;
    const colXDeadline = colXAssignee + colAssigneeW;
    const colXStatus = colXDeadline + colDeadlineW;

    doc.setFillColor(...PDF_COLORS.surfaceMuted);
    doc.rect(marginX, y, contentWidth, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PDF_COLORS.textPrimary);
    doc.text('TASK DESCRIPTION', colXTask, y + 4.8);
    doc.text('ASSIGNEE', colXAssignee, y + 4.8);
    doc.text('DEADLINE', colXDeadline, y + 4.8);
    doc.text('STATUS', colXStatus, y + 4.8);

    y += 7.5;

    // Table Rows
    actionItems.forEach((item, idx) => {
      const taskText = item.task || item.description || `Action item #${idx + 1}`;
      const assigneeText = item.assignee || 'Unassigned';
      const deadlineText = item.deadline || '—';
      const statusText = (item.status || 'Pending').toUpperCase();

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const taskLines = doc.splitTextToSize(toPdfSafeText(taskText), colTaskW - 4);
      const assigneeLines = doc.splitTextToSize(toPdfSafeText(assigneeText), colAssigneeW - 4);

      const rowHeight = Math.max(taskLines.length * 4.2, assigneeLines.length * 4.2, 7) + 3;
      y = ensurePageSpace(doc, y, rowHeight, headerMeta);

      // Alternating background
      if (idx % 2 === 1) {
        doc.setFillColor(...PDF_COLORS.surfaceSubtle);
        doc.rect(marginX, y, contentWidth, rowHeight, 'F');
      }

      doc.setTextColor(...PDF_COLORS.textPrimary);
      doc.text(taskLines, colXTask, y + 4.5);

      doc.setTextColor(...PDF_COLORS.textSecondary);
      doc.text(assigneeLines, colXAssignee, y + 4.5);
      doc.text(toPdfSafeText(deadlineText), colXDeadline, y + 4.5);

      // Status pill
      const isDone = statusText.toLowerCase() === 'completed' || statusText.toLowerCase() === 'done';
      const isProgress = statusText.toLowerCase() === 'in_progress' || statusText.toLowerCase() === 'in progress';
      const statusColor = isDone ? PDF_COLORS.success : isProgress ? PDF_COLORS.accent : PDF_COLORS.warning;
      const statusBg = isDone ? PDF_COLORS.successSoft : isProgress ? PDF_COLORS.accentSoft : PDF_COLORS.warningSoft;

      doc.setFillColor(...statusBg);
      doc.setDrawColor(...statusColor);
      doc.setLineWidth(0.2);
      doc.roundedRect(colXStatus, y + 1.5, colStatusW - 4, 4.8, 1, 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...statusColor);
      doc.text(toPdfSafeText(statusText), colXStatus + (colStatusW - 4) / 2, y + 4.8, { align: 'center' });

      doc.setDrawColor(...PDF_COLORS.border);
      doc.setLineWidth(0.15);
      doc.line(marginX, y + rowHeight, marginX + contentWidth, y + rowHeight);

      y += rowHeight + 1;
    });

    y += 6;
  }

  // 6. Key Decisions & Agreements
  const agreements = Array.isArray(minutes?.agreements) ? minutes.agreements : [];
  drawSectionHeading('Key Decisions & Agreed Points', agreements.length);

  if (agreements.length === 0) {
    y = ensurePageSpace(doc, y, 12, headerMeta);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.textMuted);
    doc.text('No explicit consensus items recorded.', marginX + 2, y);
    y += 8;
  } else {
    agreements.forEach((point, idx) => {
      const text = typeof point === 'string' ? point : (point.decision || point.text || JSON.stringify(point));
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const lines = doc.splitTextToSize(toPdfSafeText(text), contentWidth - 14);
      const blockHeight = lines.length * 4.4 + 2;

      y = ensurePageSpace(doc, y, blockHeight, headerMeta);

      // Checkmark bullet
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PDF_COLORS.success);
      doc.text('[✓]', marginX + 2, y + 3.8);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...PDF_COLORS.textPrimary);
      doc.text(lines, marginX + 11, y + 3.8);

      y += blockHeight + 2;
    });

    y += 4;
  }

  // 7. Discussion Topics
  const discussions = Array.isArray(minutes?.discussions) ? minutes.discussions : [];
  drawSectionHeading('Discussion Topics', discussions.length);

  if (discussions.length === 0) {
    y = ensurePageSpace(doc, y, 12, headerMeta);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_COLORS.textMuted);
    doc.text('No structured discussion topics listed.', marginX + 2, y);
    y += 8;
  } else {
    discussions.forEach((disc, idx) => {
      const topicTitle = disc.topic || `Topic #${idx + 1}`;
      const summaryText = disc.summary || disc.notes || '';
      const timestamp = disc.timestamp || disc.time || '';
      const keyPoints = Array.isArray(disc.key_points) ? disc.key_points : [];

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      const titleLines = doc.splitTextToSize(toPdfSafeText(topicTitle), contentWidth - 30);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      const summaryLines = doc.splitTextToSize(toPdfSafeText(summaryText), contentWidth - 10);
      const discHeight = 7 + titleLines.length * 4.5 + summaryLines.length * 4.2 + (keyPoints.length * 4.2) + 4;

      y = ensurePageSpace(doc, y, Math.min(discHeight, 45), headerMeta);

      // Card container
      doc.setFillColor(...PDF_COLORS.surfaceSubtle);
      doc.setDrawColor(...PDF_COLORS.border);
      doc.setLineWidth(0.25);
      doc.roundedRect(marginX, y, contentWidth, discHeight, 1.5, 1.5, 'FD');

      // Title & Timestamp
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(...PDF_COLORS.textPrimary);
      doc.text(titleLines, marginX + 4, y + 5.5);

      if (timestamp) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...PDF_COLORS.accent);
        doc.text(toPdfSafeText(timestamp), marginX + contentWidth - 5, y + 5.5, { align: 'right' });
      }

      let innerY = y + 7 + titleLines.length * 4.5;

      if (summaryLines.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(...PDF_COLORS.textSecondary);
        doc.text(summaryLines, marginX + 4, innerY);
        innerY += summaryLines.length * 4.2 + 2;
      }

      if (keyPoints.length > 0) {
        keyPoints.forEach((kp) => {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(...PDF_COLORS.textPrimary);
          const kpLines = doc.splitTextToSize(`• ${toPdfSafeText(kp)}`, contentWidth - 14);
          doc.text(kpLines, marginX + 6, innerY);
          innerY += kpLines.length * 3.8;
        });
      }

      y += discHeight + 4;
    });

    y += 4;
  }

  // 8. Unresolved Items / Open Questions
  const unresolved = Array.isArray(minutes?.unresolvedItems) ? minutes.unresolvedItems : [];
  if (unresolved.length > 0) {
    drawSectionHeading('Unresolved Items & Open Inquiries', unresolved.length);

    unresolved.forEach((item) => {
      const text = typeof item === 'string' ? item : (item.item || item.issue || JSON.stringify(item));
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const lines = doc.splitTextToSize(toPdfSafeText(text), contentWidth - 14);
      const blockHeight = lines.length * 4.4 + 2;

      y = ensurePageSpace(doc, y, blockHeight, headerMeta);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...PDF_COLORS.warning);
      doc.text('[?]', marginX + 2, y + 3.8);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...PDF_COLORS.textPrimary);
      doc.text(lines, marginX + 11, y + 3.8);

      y += blockHeight + 2;
    });

    y += 6;
  }

  // 9. Sign-off / Approval Block
  y = ensurePageSpace(doc, y, 28, headerMeta);
  doc.setFillColor(...PDF_COLORS.surfaceMuted);
  doc.setDrawColor(...PDF_COLORS.borderStrong);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, y, contentWidth, 24, 2, 2, 'FD');

  const isApproved = minutes?.status === 'approved';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...(isApproved ? PDF_COLORS.success : PDF_COLORS.accent));
  doc.text(
    isApproved ? 'VERIFIED & APPROVED REVIEW MINUTES' : 'DRAFT REVIEW MINUTES — PENDING FORMAL SIGN-OFF',
    marginX + 6,
    y + 7
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...PDF_COLORS.textSecondary);
  const signoffLines = [
    `Sign-off Status: ${isApproved ? `Approved on ${formatReportTimestamp(minutes?.approvedAt)}` : 'Draft version pending host/admin approval'}`,
    `Approver: ${minutes?.approver?.display_name || call?.hostName || 'Call Host'}`,
    'Generated by FrameCheck AI Review Assistant via Google Gemini multimodal processing.',
  ];
  doc.text(signoffLines.map((l) => toPdfSafeText(l)), marginX + 6, y + 12);

  // 10. Stamp page numbers & footers across all generated pages
  stampPageNumbersAndFooters(doc, generatedLabel);

  return doc;
}

/**
 * Renders the meeting minutes into a PDF Blob.
 *
 * @param {object} params
 * @returns {Promise<{ doc: jsPDF, blob: Blob }>}
 */
export async function generateMeetingMinutesPdfBlob(params) {
  const doc = await buildMeetingMinutesPdfDoc(params);
  const blob = doc.output('blob');
  return { doc, blob };
}

/**
 * Downloads the Meeting Minutes PDF directly to the client machine.
 *
 * @param {object} params
 * @param {object} params.batch
 * @param {object} params.call
 * @param {object} params.minutes
 * @returns {Promise<void>}
 */
export async function downloadMeetingMinutesPdf({ batch, call, minutes }) {
  const { doc } = await generateMeetingMinutesPdfBlob({ batch, call, minutes });
  const batchName = sanitizePdfFilename(batch?.name || 'batch');
  const callPart = call?.id ? call.id.slice(0, 8) : 'call';
  const filename = `${batchName}-MOM-${callPart}.pdf`;
  doc.save(filename);
}

/**
 * Generates the official M.O.M. PDF, uploads it to Supabase Storage in review-recordings bucket,
 * and calls public.approve_meeting_minutes RPC with action = 'approved'.
 *
 * @param {object} params
 * @param {string} params.batchId
 * @param {string} params.callId
 * @param {string} params.minutesId
 * @param {object} params.batch
 * @param {object} params.call
 * @param {object} params.minutes
 * @returns {Promise<{ storagePath: string, minutes: object }>}
 */
export async function uploadAndApproveMeetingMinutesPdf({
  batchId,
  callId,
  minutesId,
  batch,
  call,
  minutes,
}) {
  if (!batchId || !callId || !minutesId) {
    throw new Error('batchId, callId, and minutesId are required to approve meeting minutes.');
  }

  // 1. Generate PDF blob
  const { blob } = await generateMeetingMinutesPdfBlob({
    batch,
    call,
    minutes: {
      ...minutes,
      status: 'approved',
      approvedAt: new Date().toISOString(),
    },
  });

  // 2. Compute canonical storage path conforming to Migration 032 path check:
  // ^batches/[^/]+/calls/[^/]+/minutes/
  const timestamp = Date.now();
  const storagePath = `batches/${batchId}/calls/${callId}/minutes/MOM-${callId}-${timestamp}.pdf`;

  // 3. Upload to review-recordings bucket
  const { error: uploadError } = await supabase.storage
    .from('review-recordings')
    .upload(storagePath, blob, {
      contentType: 'application/pdf',
      upsert: true,
    });

  if (uploadError) {
    console.error('[meetingMinutesPdfService] Error uploading approved PDF:', uploadError);
    throw new Error(`Failed to upload approved minutes PDF to storage: ${uploadError.message}`);
  }

  // 4. Call approve_meeting_minutes RPC
  const approvedMinutes = await approveMeetingMinutes({
    minutesId,
    action: 'approved',
    pdfStoragePath: storagePath,
  });

  return {
    storagePath,
    minutes: approvedMinutes,
  };
}
