"use client";

import { useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  OFFICIAL_PLATFORM_CONFIGS,
  type SafeSocialMediaAccount,
  type SocialPlatform,
} from "@/lib/data/social-accounts-types";
import {
  disconnectSocialAccountAction,
  initiateSocialAccountConnectionAction,
  getPendingFacebookPagesAction,
  confirmFacebookPageConnectionAction,
  getPendingYouTubeChannelAction,
  confirmYouTubeChannelConnectionAction,
  cancelYouTubeChannelConnectionAction,
  getPendingXAccountAction,
  confirmXAccountConnectionAction,
  cancelXAccountConnectionAction,
  type SafeFacebookPageOption,
  type SafeYouTubeChannelOption,
  type SafeXAccountOption,
} from "@/lib/actions/social-accounts";

interface SocialAccountsClientProps {
  initialAccounts: SafeSocialMediaAccount[];
  currentAdminId: number;
  currentAdminName: string | null;
  currentAdminEmail?: string | null;
  redirectBaseUrl?: string;
}

export function SocialAccountsClient({
  initialAccounts,
  currentAdminId,
  currentAdminName,
  redirectBaseUrl = "/admin/dashboard/video-studio?tab=accounts",
}: SocialAccountsClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [accounts, setAccounts] = useState<SafeSocialMediaAccount[]>(initialAccounts);
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null);
  const [connectingPlatform, setConnectingPlatform] = useState<SocialPlatform | null>(null);

  // Modals & Flows
  const [configMissingMessage, setConfigMissingMessage] = useState<string | null>(null);

  // Facebook Page Selection Flow
  const [fbSelectionState, setFbSelectionState] = useState<string | null>(null);
  const [fbPages, setFbPages] = useState<SafeFacebookPageOption[]>([]);
  const [selectedFbPageId, setSelectedFbPageId] = useState<string | null>(null);
  const [loadingFbPages, setLoadingFbPages] = useState<boolean>(false);
  const [confirmingFbPage, setConfirmingFbPage] = useState<boolean>(false);

  // YouTube Channel Confirmation Flow (Phase 2B Step 1)
  const [ytConfirmationState, setYtConfirmationState] = useState<string | null>(null);
  const [ytChannel, setYtChannel] = useState<SafeYouTubeChannelOption | null>(null);
  const [loadingYtChannel, setLoadingYtChannel] = useState<boolean>(false);
  const [ytConfirmedCheck, setYtConfirmedCheck] = useState<boolean>(false);
  const [confirmingYtChannel, setConfirmingYtChannel] = useState<boolean>(false);

  // X (Twitter) Account Confirmation Flow (Phase 2B Step 2)
  const [xConfirmationState, setXConfirmationState] = useState<string | null>(null);
  const [xAccount, setXAccount] = useState<SafeXAccountOption | null>(null);
  const [loadingXAccount, setLoadingXAccount] = useState<boolean>(false);
  const [xConfirmedCheck, setXConfirmedCheck] = useState<boolean>(false);
  const [confirmingXAccount, setConfirmingXAccount] = useState<boolean>(false);

  // Notifications
  const [actionNotice, setActionNotice] = useState<{
    type: "success" | "error" | "info";
    message: string;
  } | null>(null);

  const platforms: SocialPlatform[] = ["INSTAGRAM", "FACEBOOK", "YOUTUBE", "X"];

  // Handle URL notifications and Page Selection trigger
  useEffect(() => {
    const errorParam = searchParams.get("error");
    const successParam = searchParams.get("success");
    const handleParam = searchParams.get("handle");
    const selectFbParam = searchParams.get("select_facebook_page");
    const confirmYtParam = searchParams.get("confirm_youtube_channel");
    const confirmXParam = searchParams.get("confirm_x_account");

    if (errorParam) {
      setActionNotice({
        type: "error",
        message: decodeURIComponent(errorParam),
      });
    } else if (successParam === "instagram_connected") {
      setActionNotice({
        type: "success",
        message: `Official REBX Instagram account ${handleParam ? `(${handleParam}) ` : ""}connected successfully!`,
      });
    }

    if (selectFbParam) {
      setFbSelectionState(selectFbParam);
      loadPendingFacebookPages(selectFbParam);
    }

    if (confirmYtParam) {
      setYtConfirmationState(confirmYtParam);
      loadPendingYouTubeChannel(confirmYtParam);
    }

    if (confirmXParam) {
      setXConfirmationState(confirmXParam);
      loadPendingXAccount(confirmXParam);
    }
  }, [searchParams]);

  async function loadPendingXAccount(stateKey: string) {
    setLoadingXAccount(true);
    setXConfirmedCheck(false);
    try {
      const res = await getPendingXAccountAction(stateKey);
      if (res.success && res.account) {
        setXAccount(res.account);
      } else {
        setActionNotice({
          type: "error",
          message: res.error || "No pending X account details found.",
        });
        setXConfirmationState(null);
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "Failed to load pending X account details.",
      });
      setXConfirmationState(null);
    } finally {
      setLoadingXAccount(false);
    }
  }

  async function handleConfirmXAccount() {
    if (!xConfirmationState || !xConfirmedCheck) return;

    setConfirmingXAccount(true);
    try {
      const res = await confirmXAccountConnectionAction({
        confirmationState: xConfirmationState,
        confirmed: true,
      });

      if (res.success) {
        setActionNotice({
          type: "success",
          message: res.message,
        });
        setXConfirmationState(null);
        setXAccount(null);
        router.replace(redirectBaseUrl);
        router.refresh();
      } else {
        setActionNotice({
          type: "error",
          message: res.message || "Failed to confirm X account connection.",
        });
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "An error occurred while confirming X account.",
      });
    } finally {
      setConfirmingXAccount(false);
    }
  }

  async function handleCancelXAccount() {
    if (xConfirmationState) {
      await cancelXAccountConnectionAction(xConfirmationState);
    }
    setXConfirmationState(null);
    setXAccount(null);
    setXConfirmedCheck(false);
    router.replace(redirectBaseUrl);
  }

  async function loadPendingYouTubeChannel(stateKey: string) {
    setLoadingYtChannel(true);
    setYtConfirmedCheck(false);
    try {
      const res = await getPendingYouTubeChannelAction(stateKey);
      if (res.success && res.channel) {
        setYtChannel(res.channel);
      } else {
        setActionNotice({
          type: "error",
          message: res.error || "No pending YouTube channel details found.",
        });
        setYtConfirmationState(null);
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "Failed to load pending YouTube channel details.",
      });
      setYtConfirmationState(null);
    } finally {
      setLoadingYtChannel(false);
    }
  }

  async function handleConfirmYouTubeChannel() {
    if (!ytConfirmationState || !ytConfirmedCheck) return;

    setConfirmingYtChannel(true);
    try {
      const res = await confirmYouTubeChannelConnectionAction({
        confirmationState: ytConfirmationState,
        confirmed: true,
      });

      if (res.success) {
        setActionNotice({
          type: "success",
          message: res.message,
        });
        setYtConfirmationState(null);
        setYtChannel(null);
        router.replace(redirectBaseUrl);
        router.refresh();
      } else {
        setActionNotice({
          type: "error",
          message: res.message || "Failed to confirm YouTube channel connection.",
        });
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "An error occurred while confirming YouTube channel.",
      });
    } finally {
      setConfirmingYtChannel(false);
    }
  }

  async function handleCancelYouTubeChannel() {
    if (ytConfirmationState) {
      await cancelYouTubeChannelConnectionAction(ytConfirmationState);
    }
    setYtConfirmationState(null);
    setYtChannel(null);
    setYtConfirmedCheck(false);
    router.replace(redirectBaseUrl);
  }

  async function loadPendingFacebookPages(stateKey: string) {
    setLoadingFbPages(true);
    try {
      const res = await getPendingFacebookPagesAction(stateKey);
      if (res.success && res.pages.length > 0) {
        setFbPages(res.pages);
        // Default to first page with publishing permissions
        const defaultPage = res.pages.find((p) => p.canPublish) || res.pages[0];
        setSelectedFbPageId(defaultPage.id);
      } else {
        setActionNotice({
          type: "error",
          message: res.error || "No candidate Facebook Pages were returned.",
        });
        setFbSelectionState(null);
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "Failed to load candidate Facebook Pages.",
      });
      setFbSelectionState(null);
    } finally {
      setLoadingFbPages(false);
    }
  }

  async function handleConfirmFacebookPage() {
    if (!fbSelectionState || !selectedFbPageId) return;

    setConfirmingFbPage(true);
    try {
      const res = await confirmFacebookPageConnectionAction({
        selectionState: fbSelectionState,
        selectedPageId: selectedFbPageId,
      });

      if (res.success) {
        setActionNotice({
          type: "success",
          message: res.message,
        });
        setFbSelectionState(null);
        router.replace(redirectBaseUrl);
        router.refresh();
      } else {
        setActionNotice({
          type: "error",
          message: res.message || "Failed to confirm Facebook Page.",
        });
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "An error occurred while confirming Facebook Page.",
      });
    } finally {
      setConfirmingFbPage(false);
    }
  }

  function getPlatformAccount(platform: SocialPlatform): SafeSocialMediaAccount | undefined {
    return accounts.find(
      (a) => a.platform === platform && a.status !== "DISCONNECTED"
    );
  }

  async function handleConnect(platform: SocialPlatform) {
    setConnectingPlatform(platform);
    setActionNotice(null);

    try {
      const res = await initiateSocialAccountConnectionAction(platform);
      if (res.success && res.redirectUrl) {
        window.location.href = res.redirectUrl;
      } else if (!res.isConfigured) {
        setConfigMissingMessage(
          res.message ||
            `Developer credentials are not configured for ${platform}.`
        );
      } else {
        setActionNotice({
          type: "error",
          message: res.message || `Failed to initiate ${platform} connection.`,
        });
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "Failed to initiate OAuth flow.",
      });
    } finally {
      setConnectingPlatform(null);
    }
  }

  async function handleDisconnect(account: SafeSocialMediaAccount) {
    if (!account.isOwner) {
      setActionNotice({
        type: "error",
        message: "Forbidden: Only the administrator who connected this account can disconnect it.",
      });
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to disconnect the official REBX ${OFFICIAL_PLATFORM_CONFIGS[account.platform].displayName} account?`
    );
    if (!confirmed) return;

    setDisconnectingId(account.id);
    setActionNotice(null);

    try {
      const res = await disconnectSocialAccountAction(account.id);
      if (res.success) {
        setAccounts((prev) =>
          prev.map((a) =>
            a.id === account.id
              ? { ...a, status: "DISCONNECTED", disconnectedAt: new Date() }
              : a
          )
        );
        setActionNotice({
          type: "success",
          message: res.message,
        });
      } else {
        setActionNotice({
          type: "error",
          message: res.message || "Failed to disconnect account.",
        });
      }
    } catch (err: any) {
      setActionNotice({
        type: "error",
        message: err?.message || "An unexpected error occurred.",
      });
    } finally {
      setDisconnectingId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Banner / Architecture Notice */}
      <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900">
              REBX Official Brand Social Accounts
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 max-w-2xl leading-normal">
              Authorize and manage official brand connections for social video publishing.
              Connections are securely bound to your administrator account with encrypted credential storage.
            </p>
          </div>
          <div className="shrink-0 text-left sm:text-right">
            <span className="text-[11px] text-neutral-400 block">Logged in as Administrator</span>
            <span className="text-xs font-semibold text-neutral-900">
              {currentAdminName || `Admin #${currentAdminId}`}
            </span>
          </div>
        </div>
      </div>

      {/* Action Notice Toast / Alert */}
      {actionNotice && (
        <div
          className={`rounded-lg p-3 text-xs flex items-center justify-between border ${
            actionNotice.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : actionNotice.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-900"
              : "bg-blue-50 border-blue-200 text-blue-900"
          }`}
        >
          <span className="font-medium">{actionNotice.message}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="font-semibold underline ml-3 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4 Platform Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {platforms.map((platform) => {
          const config = OFFICIAL_PLATFORM_CONFIGS[platform];
          const account = getPlatformAccount(platform);
          const isConnected = account?.status === "CONNECTED";
          const isExpired = account?.status === "EXPIRED";
          const isRevoked = account?.status === "REVOKED";
          const isConnecting = connectingPlatform === platform;

          return (
            <div
              key={platform}
              className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-4 shadow-xs transition hover:border-neutral-300"
            >
              <div>
                {/* Platform Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {/* Platform Badge Icon */}
                    {platform === "INSTAGRAM" && (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-tr from-amber-500 via-rose-500 to-purple-600 text-xs font-bold text-white shadow-2xs">
                        Ig
                      </span>
                    )}
                    {platform === "FACEBOOK" && (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white shadow-2xs">
                        Fb
                      </span>
                    )}
                    {platform === "YOUTUBE" && (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-600 text-xs font-bold text-white shadow-2xs">
                        Yt
                      </span>
                    )}
                    {platform === "X" && (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black text-xs font-bold text-white shadow-2xs">
                        X
                      </span>
                    )}

                    <div>
                      <h3 className="text-xs font-semibold text-neutral-900">
                        {config.displayName}
                      </h3>
                      <p className="text-[11px] text-neutral-500">{config.brandName}</p>
                    </div>
                  </div>

                  {/* Status Badge */}
                  <div>
                    {isConnected && (
                      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 border border-emerald-200">
                        Connected ✓
                      </span>
                    )}
                    {isExpired && (
                      <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
                        Token Expired
                      </span>
                    )}
                    {isRevoked && (
                      <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700 border border-rose-200">
                        Revoked
                      </span>
                    )}
                    {!account && (
                      <span className="inline-flex items-center rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600 border border-neutral-200">
                        Not Connected
                      </span>
                    )}
                  </div>
                </div>

                {/* Description */}
                <p className="mt-2 text-xs text-neutral-600 leading-snug">
                  {config.description}
                </p>

                {/* Account Details & Ownership Box */}
                <div className="mt-3 rounded-lg bg-neutral-50/80 px-3 py-2 text-[11px] border border-neutral-200/80 space-y-1">
                  <div className="flex justify-between items-center text-neutral-600">
                    <span className="font-medium text-neutral-500">
                      {platform === "FACEBOOK"
                        ? "Page Name / ID:"
                        : platform === "YOUTUBE"
                        ? "Channel / ID:"
                        : "Handle / ID:"}
                    </span>
                    <span className="font-mono text-neutral-800 truncate max-w-[220px]">
                      {account?.platformAccountName
                        ? `${account.platformAccountName} (${account.platformAccountHandle || account.platformAccountId})`
                        : account?.platformAccountHandle || account?.platformAccountId || "Not configured"}
                    </span>
                  </div>

                  <div className="flex justify-between items-center text-neutral-600">
                    <span className="font-medium text-neutral-500">Connected By:</span>
                    <span>
                      {account ? (
                        account.isOwner ? (
                          <span className="font-medium text-emerald-700">
                            You (Admin #{currentAdminId})
                          </span>
                        ) : (
                          <span className="text-neutral-700">
                            {account.connectedByAdminName || `Admin #${account.connectedByAdminId}`}
                          </span>
                        )
                      ) : (
                        <span className="text-neutral-400">None</span>
                      )}
                    </span>
                  </div>

                  {account?.connectedAt && (
                    <div className="flex justify-between items-center text-neutral-600">
                      <span className="font-medium text-neutral-500">Connected On:</span>
                      <span className="text-neutral-700" suppressHydrationWarning>
                        {new Date(account.connectedAt).toLocaleDateString()}
                      </span>
                    </div>
                  )}

                  {platform === "FACEBOOK" && isConnected ? (
                    <div className="flex justify-between items-center text-neutral-600">
                      <span className="font-medium text-neutral-500">Token Lifetime:</span>
                      <span className="text-emerald-700 font-medium text-right text-[10px]">
                        No calendar expiry (Valid until revoked)
                      </span>
                    </div>
                  ) : platform === "YOUTUBE" && isConnected ? (
                    <div className="flex justify-between items-center text-neutral-600">
                      <span className="font-medium text-neutral-500">Token Status:</span>
                      <span className="text-emerald-700 font-medium text-right text-[10px]">
                        Active (Offline Refresh Token Saved)
                      </span>
                    </div>
                  ) : account?.tokenExpiresAt ? (
                    <div className="flex justify-between items-center text-neutral-600">
                      <span className="font-medium text-neutral-500">Token Expires:</span>
                      <span className={isExpired ? "text-rose-600 font-semibold" : "text-neutral-700"} suppressHydrationWarning>
                        {new Date(account.tokenExpiresAt).toLocaleDateString()}
                      </span>
                    </div>
                  ) : null}
                </div>

                {/* X (Twitter) Automatic Publishing Deferral Notice */}
                {platform === "X" && (
                  <div className="mt-2 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 flex items-start gap-1.5">
                    <span className="font-semibold text-amber-800 shrink-0">Auto-Publish:</span>
                    <span className="text-[10.5px] leading-snug text-amber-800">
                      Automatic video publishing to X (Twitter) is currently unavailable. Manual sharing supported via Project editor.
                    </span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="mt-3.5 pt-2.5 border-t border-neutral-100 flex items-center justify-between gap-2">
                {isConnected && account ? (
                  <>
                    {account.isOwner ? (
                      <button
                        type="button"
                        onClick={() => handleDisconnect(account)}
                        disabled={disconnectingId === account.id}
                        className="rounded-md border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 transition cursor-pointer disabled:opacity-50"
                      >
                        {disconnectingId === account.id ? "Disconnecting..." : "Disconnect Account"}
                      </button>
                    ) : (
                      <span
                        title="Only the administrator who authorized this connection can disconnect it."
                        className="text-[11px] text-neutral-400 italic cursor-not-allowed"
                      >
                        Disconnect locked (Admin owned)
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => handleConnect(platform)}
                      disabled={isConnecting}
                      className="rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 transition cursor-pointer disabled:opacity-50"
                    >
                      {isConnecting ? "Starting OAuth..." : "Reauthorize"}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleConnect(platform)}
                    disabled={isConnecting}
                    className="w-full rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50"
                  >
                    {isConnecting
                      ? `Connecting ${config.displayName}...`
                      : `Connect ${config.displayName}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Facebook Page Selection Modal */}
      {fbSelectionState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">
                  Select Official REBX Facebook Page
                </h3>
                <p className="text-xs text-neutral-500">
                  Choose the official Page for publishing property videos and posts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFbSelectionState(null)}
                className="text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {loadingFbPages ? (
              <div className="py-8 text-center text-xs text-neutral-500">
                Loading Facebook Pages from Meta...
              </div>
            ) : fbPages.length === 0 ? (
              <div className="py-6 text-center text-xs text-rose-600 space-y-2">
                <p className="font-semibold">No Facebook Pages Found</p>
                <p className="text-neutral-600">
                  Your Facebook account is not associated with any Pages with publishing permissions (CREATE_CONTENT).
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {fbPages.map((page) => (
                  <label
                    key={page.id}
                    className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition ${
                      selectedFbPageId === page.id
                        ? "border-blue-600 bg-blue-50/50"
                        : "border-neutral-200 hover:bg-neutral-50"
                    } ${!page.canPublish ? "opacity-60 cursor-not-allowed" : ""}`}
                  >
                    <input
                      type="radio"
                      name="fbPage"
                      value={page.id}
                      checked={selectedFbPageId === page.id}
                      onChange={() => page.canPublish && setSelectedFbPageId(page.id)}
                      disabled={!page.canPublish}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-neutral-900 truncate">
                          {page.name}
                        </span>
                        {page.canPublish ? (
                          <span className="text-[10px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            Publishing Ready ✓
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                            Missing CREATE_CONTENT
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {page.category} · Page ID: {page.id}
                      </p>
                    </div>
                  </label>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
              <button
                type="button"
                onClick={() => setFbSelectionState(null)}
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmFacebookPage}
                disabled={confirmingFbPage || !selectedFbPageId || loadingFbPages}
                className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition cursor-pointer disabled:opacity-50"
              >
                {confirmingFbPage ? "Connecting..." : "Confirm & Connect Page"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* YouTube Channel Official Confirmation Modal (Phase 2B Step 1) */}
      {ytConfirmationState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-red-600 text-xs font-bold text-white">
                  Yt
                </span>
                <h3 className="text-sm font-semibold text-neutral-900">
                  Confirm Official REBX YouTube Channel
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCancelYouTubeChannel}
                className="text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-neutral-600 leading-relaxed">
              Google authorization completed. Please review the retrieved channel details below to confirm that this is the official REBX YouTube channel before connecting.
            </p>

            {loadingYtChannel ? (
              <div className="py-8 text-center text-xs text-neutral-500">
                Loading YouTube channel details from Google...
              </div>
            ) : ytChannel ? (
              <div className="space-y-4">
                {/* Channel Details Card */}
                <div className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 flex items-start gap-3.5">
                  {ytChannel.thumbnailUrl ? (
                    <img
                      src={ytChannel.thumbnailUrl}
                      alt={ytChannel.title}
                      className="h-12 w-12 rounded-full border border-neutral-200 object-cover shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-full bg-red-600 flex items-center justify-center text-white font-bold text-base shrink-0">
                      Yt
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-semibold text-neutral-900 truncate">
                      {ytChannel.title}
                    </h4>
                    <p className="text-xs text-neutral-500 font-mono">
                      {ytChannel.customUrl ? (ytChannel.customUrl.startsWith("@") ? ytChannel.customUrl : `@${ytChannel.customUrl}`) : "No custom handle"}
                    </p>
                    <p className="text-[11px] text-neutral-400 mt-1 font-mono truncate">
                      Channel ID: {ytChannel.channelId}
                    </p>
                    {ytChannel.description && (
                      <p className="text-[11px] text-neutral-600 mt-1 line-clamp-2 leading-relaxed">
                        {ytChannel.description}
                      </p>
                    )}
                  </div>
                </div>

                {/* Explicit Confirmation Checkbox (Mandatory Requirement) */}
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3.5 space-y-2">
                  <div className="flex items-start gap-2.5">
                    <input
                      id="rebx-yt-confirm"
                      type="checkbox"
                      checked={ytConfirmedCheck}
                      onChange={(e) => setYtConfirmedCheck(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                    <label
                      htmlFor="rebx-yt-confirm"
                      className="text-xs font-semibold text-amber-950 cursor-pointer select-none leading-relaxed"
                    >
                      I confirm that this is the official REBX YouTube channel.
                    </label>
                  </div>
                  <p className="text-[11px] text-amber-900/80 pl-6 leading-relaxed">
                    By confirming, you authorize this YouTube channel to be linked to REBX for uploading and publishing promotional real estate videos.
                  </p>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-rose-600">
                Failed to retrieve YouTube channel details. Please try reconnecting.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
              <button
                type="button"
                onClick={handleCancelYouTubeChannel}
                disabled={confirmingYtChannel}
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmYouTubeChannel}
                disabled={confirmingYtChannel || !ytConfirmedCheck || !ytChannel}
                className="rounded-md bg-red-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-red-700 transition cursor-pointer disabled:opacity-50"
              >
                {confirmingYtChannel ? "Connecting Channel..." : "Confirm & Connect YouTube"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* X (Twitter) Account Confirmation Modal (Phase 2B Step 2) */}
      {xConfirmationState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-black text-xs font-bold text-white">
                  X
                </span>
                <h3 className="text-sm font-semibold text-neutral-900">
                  Confirm Official REBX X (Twitter) Account
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCancelXAccount}
                className="text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-neutral-600 leading-relaxed">
              X authorization completed with PKCE. Please review the retrieved account details below to confirm that this is the official REBX X account before connecting.
            </p>

            {loadingXAccount ? (
              <div className="py-8 text-center text-xs text-neutral-500">
                Loading X account details from X API v2...
              </div>
            ) : xAccount ? (
              <div className="space-y-4">
                {/* Account Details Card */}
                <div className="rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 flex items-start gap-3.5">
                  {xAccount.profileImageUrl ? (
                    <img
                      src={xAccount.profileImageUrl}
                      alt={xAccount.name}
                      className="h-12 w-12 rounded-full border border-neutral-200 object-cover shrink-0"
                    />
                  ) : (
                    <div className="h-12 w-12 rounded-full bg-black flex items-center justify-center text-white font-bold text-base shrink-0">
                      X
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-semibold text-neutral-900 truncate">
                      {xAccount.name}
                    </h4>
                    <p className="text-xs text-neutral-500 font-mono">
                      {xAccount.username.startsWith("@") ? xAccount.username : `@${xAccount.username}`}
                    </p>
                    <p className="text-[11px] text-neutral-400 mt-1 font-mono truncate">
                      X User ID: {xAccount.id}
                    </p>
                  </div>
                </div>

                {/* Explicit Confirmation Checkbox (Mandatory Requirement) */}
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3.5 space-y-2">
                  <div className="flex items-start gap-2.5">
                    <input
                      id="rebx-x-confirm"
                      type="checkbox"
                      checked={xConfirmedCheck}
                      onChange={(e) => setXConfirmedCheck(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-black focus:ring-black cursor-pointer"
                    />
                    <label
                      htmlFor="rebx-x-confirm"
                      className="text-xs font-semibold text-amber-950 cursor-pointer select-none leading-relaxed"
                    >
                      I confirm that this is the official REBX X account.
                    </label>
                  </div>
                  <p className="text-[11px] text-amber-900/80 pl-6 leading-relaxed">
                    By confirming, you authorize this X (Twitter) account to be linked to REBX for publishing promotional posts and real estate video announcements.
                  </p>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-rose-600">
                Failed to retrieve X account details. Please try reconnecting.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
              <button
                type="button"
                onClick={handleCancelXAccount}
                disabled={confirmingXAccount}
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmXAccount}
                disabled={confirmingXAccount || !xConfirmedCheck || !xAccount}
                className="rounded-md bg-black px-4 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 transition cursor-pointer disabled:opacity-50"
              >
                {confirmingXAccount ? "Connecting Account..." : "Confirm & Connect X"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Configuration Missing Alert Modal */}
      {configMissingMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-900">
                {configMissingMessage.toLowerCase().includes("x") || configMissingMessage.toLowerCase().includes("twitter")
                  ? "X (Twitter) App Credentials Required"
                  : configMissingMessage.toLowerCase().includes("google") || configMissingMessage.toLowerCase().includes("youtube")
                  ? "Google OAuth Credentials Required"
                  : "Meta App Credentials Required"}
              </h3>
              <button
                type="button"
                onClick={() => setConfigMissingMessage(null)}
                className="text-neutral-400 hover:text-neutral-600 text-sm font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-2">
              <p className="font-semibold">Missing Server Environment Variables</p>
              <p className="leading-relaxed">{configMissingMessage}</p>
              <div className="rounded bg-amber-100/70 p-2 font-mono text-[11px] text-amber-950">
                {configMissingMessage.toLowerCase().includes("x") || configMissingMessage.toLowerCase().includes("twitter") ? (
                  <>
                    X_CLIENT_ID=&lt;your_x_client_id&gt;<br />
                    X_CLIENT_SECRET=&lt;your_x_client_secret_optional&gt;<br />
                    X_REDIRECT_URI=http://localhost:3000/api/admin/social/x/callback
                  </>
                ) : configMissingMessage.toLowerCase().includes("google") || configMissingMessage.toLowerCase().includes("youtube") ? (
                  <>
                    GOOGLE_CLIENT_ID=&lt;your_google_client_id&gt;<br />
                    GOOGLE_CLIENT_SECRET=&lt;your_google_client_secret&gt;
                  </>
                ) : (
                  <>
                    META_APP_ID=&lt;your_meta_app_id&gt;<br />
                    META_APP_SECRET=&lt;your_meta_app_secret&gt;<br />
                    META_GRAPH_API_VERSION=v27.0
                  </>
                )}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setConfigMissingMessage(null)}
                className="rounded-md bg-neutral-900 px-4 py-2 text-xs font-medium text-white hover:bg-neutral-800 transition cursor-pointer"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
