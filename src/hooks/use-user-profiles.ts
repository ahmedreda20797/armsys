// src/hooks/use-user-profiles.ts
// ══════════════════════════════════════════════════════════════
//  §USER-PROFILES — client data layer (React Query)
//
//  The ONE network surface for viewing/editing another user's
//  profile. Components never fetch. The server is the authorization
//  authority: the response's `sections` flags and `canEdit` mirror
//  exactly what the server serialized — the UI renders only that,
//  never its own permission math.
//
//  Invalidation contract: a successful edit/photo change refreshes
//  the profile view AND the Connect surfaces that carry display
//  identity (conversation list titles, member details, avatars).
// ══════════════════════════════════════════════════════════════

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/query-provider';
import type { UserProfileView } from '@/lib/profiles/profile-fields';

interface UserProfileResponse { data: UserProfileView }

export const userProfileKeys = {
  view: (userId: string) => ['user-profiles', 'view', userId] as const,
};

/**
 * View ONE user's profile through the SAME permission-filtered
 * endpoint Connect and the directory use. Disabled while closed so a
 * hidden dialog never polls.
 */
export function useUserProfile(userId: string | null, enabled = true) {
  return useQuery<UserProfileView>({
    queryKey: userProfileKeys.view(userId ?? 'none'),
    enabled: Boolean(userId) && enabled,
    staleTime: 15_000,
    retry: 1,
    queryFn: async () => {
      const res = await apiFetch<UserProfileResponse>(
        `/api/profiles/${encodeURIComponent(userId ?? '')}`,
      );
      return res.data;
    },
  });
}

export interface UserProfileEditVars {
  patch: Partial<Record<'name' | 'jobTitle' | 'mobile' | 'responsibilities', string | null>>;
}

/**
 * Manager edit of ANOTHER user's profile fields (allowlisted
 * server-side). Refreshes the profile view and the Connect identity
 * surfaces on success.
 */
export function useUserProfileEdit(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patch }: UserProfileEditVars) => {
      await apiFetch(`/api/profiles/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['user-profiles'] });
      // Conversation list titles / member emails / avatars may change.
      queryClient.invalidateQueries({ queryKey: ['connect'] });
    },
    retry: false,
  });
}

/**
 * Manager upload/removal of ANOTHER user's profile picture — the
 * SAME data: URL storage and server re-encode pipeline as the
 * existing photo workflows. FormData with the cropped square.
 */
export function useUserProfilePhoto(userId: string) {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['user-profiles'] });
    queryClient.invalidateQueries({ queryKey: ['connect'] });
    queryClient.invalidateQueries({ queryKey: ['connect', 'conversations'] });
  };
  return {
    upload: useMutation({
      mutationFn: async (file: Blob) => {
        const form = new FormData();
        form.append('file', new File([file], 'avatar.png', { type: file.type || 'image/png' }));
        const res = await apiFetch<{ success: boolean; photoURL: string }>(
          `/api/profiles/${encodeURIComponent(userId)}/photo`,
          { method: 'POST', body: form },
        );
        return res.photoURL;
      },
      onSuccess: invalidate,
      retry: false,
    }),
    remove: useMutation({
      mutationFn: async () => {
        await apiFetch(`/api/profiles/${encodeURIComponent(userId)}/photo`, { method: 'DELETE' });
      },
      onSuccess: invalidate,
      retry: false,
    }),
  };
}
