'use client';

import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { useLanguage } from '@/components/LanguageProvider';
import { LiveChatWorkspace } from '@/components/live-chat/LiveChatWorkspace';

function ChatPageInner() {
  const { dict } = useLanguage();
  const searchParams = useSearchParams();
  const chatId = searchParams.get('chatId') || '';
  const [isFullscreen, setIsFullscreen] = useState(true);

  return (
    <AppShell title={dict.chat.shellTitle} fullScreen={isFullscreen} hideBottomNav>
      <LiveChatWorkspace
        initialChatId={chatId}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
      />
    </AppShell>
  );
}

export default function LiveChatPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#05070B]" />}>
      <ChatPageInner />
    </Suspense>
  );
}
