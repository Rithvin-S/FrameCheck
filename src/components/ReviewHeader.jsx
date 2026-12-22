import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { AppearanceToggle } from './AppearanceToggle.jsx';
import { NotificationBell } from './NotificationBell.jsx';
import { WorkspaceLayoutMenu } from './WorkspaceLayoutMenu.jsx';
import { calculatePopoverCoords } from './popoverPositioning.js';
import { REVIEW_STATUS_LABELS } from '../services/batchService.js';
import { formatRoleLabel } from '../services/profileService.js';
import { MeetingMinutesModal } from './MeetingMinutesModal.jsx';
import './Header.css';
import './ReviewHeader.css';

/**
 * Modern Review Workspace Header for FrameCheck.
 *
 * Enforces predictable, dedicated layout boundaries across three groups:
 * 1. Workspace Identity (Brand -> Back to Batch -> Batch Name -> Review Status -> FigJam Workspace Switcher)
 * 2. Review Context (Image Position Pill, neatly centered)
 * 3. Workspace Actions (Figma Collaborator Presence -> Primary Actions [Present, Review Call] -> Layout Popover -> Secondary Utilities)
 */
export function ReviewHeader({
  batchId,
  batchName,
  batchReviewStatus = null,
  currentPosition,
  totalImages,
  activeReviewers = [],
  currentUserId = null,
  followingUserId = null,
  onFollowReviewer = null,
  onStopFollowing = null,
  canReview = false,
  images = [],
  onToggleFocusMode = null,
  panelLayout = 'default',
  onTogglePanelLayout = null,
  onResetPanelSizes = null,
  isThumbnailsVisible = true,
  onToggleThumbnailsVisible = null,
  isSidebarVisible = true,
  onToggleSidebarVisible = null,
  onShowAllPanels = null,
  activeLayoutId = 'preset-default',
  activeLayoutName = 'Default',
  isLayoutModified = false,
  savedLayouts = [],
  onApplyLayout = null,
  onSaveLayout = null,
  onDeleteLayout = null,
  onOpenPreferences = null,
  onTogglePresentationMode = null,
  onOpenOnboarding = null,
  activeCall = null,
  onOpenReviewCall = null,
  activeSidebarMode = 'comments',
  onOpenActivity = null,
  onOpenVersionHistory = null,
}) {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [isMomOpen, setIsMomOpen] = useState(false);

  // Overflow (⋮) menu popover state
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [moreCoords, setMoreCoords] = useState(null);
  const moreBtnRef = useRef(null);
  const morePopoverRef = useRef(null);

  // Collaborator presence popover state
  const [isCollabOpen, setIsCollabOpen] = useState(false);
  const [collabCoords, setCollabCoords] = useState(null);
  const collabBtnRef = useRef(null);
  const collabPopoverRef = useRef(null);

  // Calculate viewport-aware coordinates for Active Collaborators Popover
  const updateCollabCoords = useCallback(() => {
    if (!collabBtnRef.current) return;
    const coords = calculatePopoverCoords(collabBtnRef.current, {
      preferredWidth: 280,
      estimatedHeight: 280,
      maxLimitHeight: 400,
      margin: 12,
      gap: 8,
      align: 'left',
    });
    setCollabCoords(coords);
  }, []);

  useLayoutEffect(() => {
    if (isCollabOpen) {
      updateCollabCoords();
    }
  }, [isCollabOpen, updateCollabCoords]);

  // Keep popover coordinates aligned on resize or scroll
  useEffect(() => {
    if (!isCollabOpen) return;

    const handleUpdate = () => {
      updateCollabCoords();
    };

    window.addEventListener('resize', handleUpdate);
    window.addEventListener('scroll', handleUpdate, true);
    return () => {
      window.removeEventListener('resize', handleUpdate);
      window.removeEventListener('scroll', handleUpdate, true);
    };
  }, [isCollabOpen, updateCollabCoords]);

  // Close collaborator popover on click outside or Escape key
  useEffect(() => {
    if (!isCollabOpen) return;

    const handlePointerDown = (e) => {
      const isInsideBtn = collabBtnRef.current && collabBtnRef.current.contains(e.target);
      const isInsidePopover = collabPopoverRef.current && collabPopoverRef.current.contains(e.target);
      if (!isInsideBtn && !isInsidePopover) {
        setIsCollabOpen(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsCollabOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCollabOpen]);

  const updateMoreCoords = useCallback(() => {
    if (!moreBtnRef.current) return;
    const coords = calculatePopoverCoords(moreBtnRef.current, {
      preferredWidth: 270,
      estimatedHeight: 360,
      maxLimitHeight: 480,
      margin: 12,
      gap: 8,
      align: 'right',
    });
    setMoreCoords(coords);
  }, []);

  useLayoutEffect(() => {
    if (isMoreOpen) {
      updateMoreCoords();
    }
  }, [isMoreOpen, updateMoreCoords]);

  useEffect(() => {
    if (!isMoreOpen) return;
    const handleUpdate = () => updateMoreCoords();
    const handlePointerDown = (e) => {
      const insideBtn = moreBtnRef.current && moreBtnRef.current.contains(e.target);
      const insidePop = morePopoverRef.current && morePopoverRef.current.contains(e.target);
      if (!insideBtn && !insidePop) {
        setIsMoreOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsMoreOpen(false);
    };
    window.addEventListener('resize', handleUpdate);
    window.addEventListener('scroll', handleUpdate, true);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleUpdate);
      window.removeEventListener('scroll', handleUpdate, true);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMoreOpen, updateMoreCoords]);

  const handleToggleCollab = useCallback(() => {
    if (!isCollabOpen) {
      updateCollabCoords();
    }
    setIsCollabOpen((prev) => !prev);
  }, [isCollabOpen, updateCollabCoords]);

  const imageIndexMap = useMemo(() => {
    const map = new Map();
    if (Array.isArray(images)) {
      images.forEach((img, idx) => {
        if (img?.id) map.set(img.id, idx + 1);
      });
    }
    return map;
  }, [images]);

  const activeReviewersSummary = useMemo(() => {
    if (!activeReviewers || activeReviewers.length === 0) return '';
    return activeReviewers
      .map((r) => (r.userId === currentUserId ? `${r.displayName} (You)` : r.displayName))
      .join(', ');
  }, [activeReviewers, currentUserId]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch {
      // Keep current workspace visible if sign-out fails so user can retry.
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <>
      <header className="fc-review-header">
      {/* 1. Workspace Identity */}
      <div className="fc-review-identity-group">
        <Link to="/dashboard" className="fc-brand" title="Go to Dashboard" aria-label="FrameCheck Dashboard">
          <span className="fc-brand-mark" aria-hidden="true">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect
                x="3"
                y="3"
                width="18"
                height="18"
                rx="4"
                stroke="currentColor"
                strokeWidth="2"
              />
              <circle
                cx="12"
                cy="12"
                r="4.5"
                stroke="currentColor"
                strokeWidth="2"
              />
            </svg>
          </span>
          <span className="fc-brand-name">FrameCheck</span>
        </Link>

        <span className="fc-review-crumb-sep" aria-hidden="true">/</span>

        <Link
          to={`/batches/${batchId}`}
          className="fc-review-back-link"
          title="Return to Batch Details"
          aria-label="Return to Batch Details"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10 13L5 8l5-5" />
          </svg>
          <span className="fc-back-text">Back to Batch</span>
        </Link>

        {batchName ? (
          <span className="fc-review-batch-name" title={batchName}>
            {batchName}
          </span>
        ) : null}

        {batchReviewStatus && REVIEW_STATUS_LABELS[batchReviewStatus] ? (
          <span
            className={`fc-review-status-badge fc-review-status-${batchReviewStatus}`}
            title={`Status: ${REVIEW_STATUS_LABELS[batchReviewStatus]}`}
          >
            <span className="fc-status-dot" aria-hidden="true" />
            <span className="fc-status-text">{REVIEW_STATUS_LABELS[batchReviewStatus]}</span>
          </span>
        ) : null}
      </div>

      {/* 2. Center Top Navigation Tabs (Review, Whiteboard, Collaborators, Activity, Version History) */}
      {batchId ? (
        <nav className="fc-workspace-nav-switcher" aria-label="Workspace navigation">
          <span
            className={`fc-workspace-tab${activeSidebarMode !== 'activity' ? ' fc-workspace-tab-active' : ' fc-workspace-tab-link'}`}
            aria-current={activeSidebarMode !== 'activity' ? 'page' : undefined}
            title="Review Workspace"
          >
            <span>Review</span>
          </span>
          <Link
            to={`/batches/${batchId}/whiteboard`}
            className="fc-workspace-tab fc-workspace-tab-link"
            title="Switch to Collaborative Whiteboard"
            aria-label="Collaborative Whiteboard"
          >
            <span>Whiteboard</span>
          </Link>
          <button
            ref={collabBtnRef}
            type="button"
            className={`fc-workspace-tab fc-workspace-tab-btn${isCollabOpen ? ' fc-workspace-tab-active' : ' fc-workspace-tab-link'}`}
            onClick={handleToggleCollab}
            aria-expanded={isCollabOpen}
            aria-haspopup="dialog"
            title={`Active Collaborators (${activeReviewers?.length || 1})`}
          >
            <span>Collaborators ({activeReviewers?.length > 0 ? activeReviewers.length : 1})</span>
          </button>
          {onOpenActivity ? (
            <button
              type="button"
              className={`fc-workspace-tab fc-workspace-tab-btn${activeSidebarMode === 'activity' ? ' fc-workspace-tab-active' : ' fc-workspace-tab-link'}`}
              onClick={onOpenActivity}
              title="Open Activity Feed"
            >
              <span>Activity</span>
            </button>
          ) : null}
          {onOpenVersionHistory ? (
            <button
              type="button"
              className="fc-workspace-tab fc-workspace-tab-btn fc-workspace-tab-link"
              onClick={onOpenVersionHistory}
              title="Open Version History"
            >
              <span>Version History</span>
            </button>
          ) : null}
        </nav>
      ) : null}

      {/* 3. Right Presence + Review Call Button Alone + Compact Menu */}
      <div className="fc-review-actions-group fc-review-right-solo">
        <div className="fc-collab-presence-container">
          <button
            type="button"
            className={`fc-collab-trigger-btn${isCollabOpen ? ' fc-collab-trigger-active' : ''}`}
            onClick={handleToggleCollab}
            title={`Active Collaborators (${activeReviewers?.length || 1}): ${activeReviewersSummary || 'Live'}. Click to view details.`}
            aria-label={`Live collaborators: ${activeReviewers?.length || 1} active`}
            aria-expanded={isCollabOpen}
            aria-haspopup="dialog"
          >
            {activeReviewers && activeReviewers.length > 0 ? (
              <span className="fc-collab-avatar-stack" aria-hidden="true">
                {activeReviewers.slice(0, 2).map((r) => (
                  <span
                    key={r.userId || r.displayName}
                    className="fc-collab-avatar"
                    style={{ backgroundColor: r.color || '#6366F1' }}
                  >
                    {(r.displayName || 'R').slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {activeReviewers.length > 2 ? (
                  <span className="fc-collab-avatar fc-collab-avatar-more">
                    +{activeReviewers.length - 2}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="fc-collab-live-pill">
              <span className="fc-collab-live-dot" aria-hidden="true" />
              <span className="fc-collab-btn-label">Live</span>
            </span>
          </button>

          {isCollabOpen && typeof document !== 'undefined' && document.body
            ? createPortal(
                <div
                  ref={collabPopoverRef}
                  className="fc-collab-popover"
                  role="dialog"
                  aria-label="Active Collaborators"
                  style={
                    collabCoords
                      ? {
                          left: `${collabCoords.left}px`,
                          top: collabCoords.top === 'auto' ? 'auto' : `${collabCoords.top}px`,
                          bottom: collabCoords.bottom === 'auto' ? 'auto' : `${collabCoords.bottom}px`,
                          width: `${collabCoords.width}px`,
                          maxHeight: `${collabCoords.maxHeight}px`,
                        }
                      : undefined
                  }
                >
                  <div className="fc-collab-popover-header">
                    <div className="fc-collab-popover-title-row">
                      <span className="fc-collab-popover-title">Active Collaborators</span>
                      <span className="fc-collab-count-badge">{activeReviewers?.length || 1}</span>
                    </div>
                    <span className="fc-collab-popover-subtitle">
                      Real-time collaborators in this batch
                    </span>
                  </div>

                  <div className="fc-collab-popover-list" role="list">
                    {(activeReviewers && activeReviewers.length > 0
                      ? activeReviewers
                      : [{ userId: currentUserId || 'self', displayName: 'You', color: '#4F46E5' }]
                    ).map((r) => {
                      const isSelf = r.userId === currentUserId || r.userId === 'self';
                      const isFollowed = r.userId === followingUserId;
                      const imgPos = r.selectedImageId
                        ? imageIndexMap.get(r.selectedImageId)
                        : null;
                      const initials = (r.displayName || 'R').slice(0, 2).toUpperCase();

                      return (
                        <div
                          key={r.userId}
                          className={`fc-collab-entry${isFollowed ? ' fc-collab-entry-followed' : ''}${
                            isSelf ? ' fc-collab-entry-self' : ''
                          }`}
                          role="listitem"
                        >
                          <span
                            className="fc-collab-entry-avatar"
                            style={{ backgroundColor: r.color }}
                            aria-hidden="true"
                          >
                            {initials}
                          </span>

                          <div className="fc-collab-entry-info">
                            <div className="fc-collab-entry-name-row">
                              <span className="fc-collab-entry-name">{r.displayName}</span>
                              {isSelf ? (
                                <span className="fc-collab-you-badge">You</span>
                              ) : null}
                              {isFollowed ? (
                                <span className="fc-collab-following-badge">Following</span>
                              ) : null}
                            </div>
                            <span className="fc-collab-entry-status">
                              {imgPos
                                ? `Viewing Image ${imgPos}`
                                : r.followingUserId
                                ? 'Following a reviewer'
                                : 'Active in batch'}
                            </span>
                          </div>

                          {canReview && !isSelf ? (
                            <div className="fc-collab-entry-action">
                              {isFollowed ? (
                                <button
                                  type="button"
                                  className="fc-collab-action-btn fc-collab-stop-btn"
                                  onClick={() => {
                                    onStopFollowing?.();
                                  }}
                                  title={`Stop following ${r.displayName}`}
                                >
                                  Stop
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="fc-collab-action-btn fc-collab-follow-btn"
                                  onClick={() => {
                                    onFollowReviewer?.(r.userId);
                                  }}
                                  title={`Follow ${r.displayName}'s viewport and image navigation`}
                                >
                                  Follow
                                </button>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>,
                document.body
              )
            : null}
        </div>

        {/* Review Call Button Alone in Top Bar */}
        {canReview && onOpenReviewCall ? (
          <button
            type="button"
            className={`fc-btn fc-btn-primary fc-btn-sm fc-header-call-btn-solo ${activeCall ? 'is-active-call' : ''}`}
            onClick={onOpenReviewCall}
            title={
              activeCall
                ? `Join active Review Call (${activeCall.participantCount || 1} participant${(activeCall.participantCount || 1) > 1 ? 's' : ''})`
                : 'Start a Review Call with other reviewers'
            }
            aria-label={activeCall ? 'Join Review Call' : 'Review Call'}
          >
            {activeCall ? (
              <span className="fc-call-header-dot" aria-hidden="true" />
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M23 7l-7 5 7 5V7z" />
                <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
              </svg>
            )}
            <span>
              {activeCall ? `Join Call (${activeCall.participantCount || 1})` : 'Review Call'}
            </span>
          </button>
        ) : null}

        {/* Light / Dark Mode Toggle Button */}
        <AppearanceToggle />

        {/* Compact Overflow Menu (⋮) keeping Minutes, Layout, Preferences, Notifications & Sign Out accessible */}
        <button
          ref={moreBtnRef}
          type="button"
          className={`fc-header-more-btn${isMoreOpen ? ' is-open' : ''}`}
          onClick={() => setIsMoreOpen((prev) => !prev)}
          aria-label="Workspace menu"
          aria-expanded={isMoreOpen}
          aria-haspopup="menu"
          title="Workspace options, Meeting Minutes, Theme & Account"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="12" cy="5" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="12" cy="19" r="1.8" />
          </svg>
        </button>

        {isMoreOpen && typeof document !== 'undefined' && document.body
          ? createPortal(
              <div
                ref={morePopoverRef}
                className="fc-header-more-popover"
                role="menu"
                aria-label="Workspace options"
                style={
                  moreCoords
                    ? {
                        left: `${moreCoords.left}px`,
                        top: moreCoords.top === 'auto' ? 'auto' : `${moreCoords.top}px`,
                        bottom: moreCoords.bottom === 'auto' ? 'auto' : `${moreCoords.bottom}px`,
                        width: `${moreCoords.width}px`,
                        maxHeight: `${moreCoords.maxHeight}px`,
                      }
                    : undefined
                }
              >
                {profile ? (
                  <div className="fc-more-user-row">
                    <span className="fc-user-avatar-initial" aria-hidden="true">
                      {(profile.display_name || 'U').slice(0, 1).toUpperCase()}
                    </span>
                    <div className="fc-more-user-meta">
                      <span className="fc-more-user-name">{profile.display_name}</span>
                      <span className="fc-more-user-role">{formatRoleLabel(profile.role)}</span>
                    </div>
                    <div className="fc-more-quick-widgets">
                      <NotificationBell />
                    </div>
                  </div>
                ) : null}

                {canReview ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="fc-more-menu-item"
                    onClick={() => {
                      setIsMoreOpen(false);
                      setIsMomOpen(true);
                    }}
                  >
                    <span>Meeting Minutes (M.O.M.)</span>
                  </button>
                ) : null}

                {onTogglePresentationMode ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="fc-more-menu-item"
                    onClick={() => {
                      setIsMoreOpen(false);
                      onTogglePresentationMode();
                    }}
                  >
                    <span>Presentation Mode</span>
                  </button>
                ) : null}

                {onOpenPreferences ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="fc-more-menu-item"
                    onClick={() => {
                      setIsMoreOpen(false);
                      onOpenPreferences();
                    }}
                  >
                    <span>Workspace Preferences</span>
                  </button>
                ) : null}

                {onOpenOnboarding ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="fc-more-menu-item"
                    onClick={() => {
                      setIsMoreOpen(false);
                      onOpenOnboarding();
                    }}
                  >
                    <span>Workflow Guide</span>
                  </button>
                ) : null}

                {onTogglePanelLayout ? (
                  <div className="fc-more-layout-wrap">
                    <WorkspaceLayoutMenu
                      panelLayout={panelLayout}
                      onTogglePanelLayout={onTogglePanelLayout}
                      onResetPanelSizes={onResetPanelSizes}
                      isThumbnailsVisible={isThumbnailsVisible}
                      onToggleThumbnailsVisible={onToggleThumbnailsVisible}
                      isSidebarVisible={isSidebarVisible}
                      onToggleSidebarVisible={onToggleSidebarVisible}
                      onShowAllPanels={onShowAllPanels}
                      activeLayoutId={activeLayoutId}
                      activeLayoutName={activeLayoutName}
                      isModified={isLayoutModified}
                      savedLayouts={savedLayouts}
                      onApplyLayout={onApplyLayout}
                      onSaveLayout={onSaveLayout}
                      onDeleteLayout={onDeleteLayout}
                      onOpenPreferences={onOpenPreferences}
                    />
                  </div>
                ) : null}

                {profile ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="fc-more-menu-item fc-more-menu-danger"
                    onClick={handleSignOut}
                    disabled={signingOut}
                  >
                    <span>{signingOut ? 'Signing out…' : 'Sign Out'}</span>
                  </button>
                ) : null}
              </div>,
              document.body
            )
          : null}
      </div>
      </header>

      {isMomOpen && (
        <MeetingMinutesModal
          isOpen={isMomOpen}
          onClose={() => setIsMomOpen(false)}
          batchId={batchId}
          batchName={batchName}
          reviewCallId={activeCall?.id}
          user={profile}
          profile={profile}
          initialCall={activeCall}
        />
      )}
    </>
  );
}
