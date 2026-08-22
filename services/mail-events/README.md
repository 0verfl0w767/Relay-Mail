# Mail event architecture

현재 단일 Webmail 인스턴스에서는 로그인 세션별 pooled IMAP 연결이 선택된 메일함을 IDLE로 감시하고 `/api/mail/events`가 변경 이벤트만 SSE로 전달합니다. HTTP heartbeat와 IMAP NOOP가 프록시 연결을 유지하고 끊어진 IMAP 연결을 다시 엽니다. 브라우저는 이벤트를 받으면 현재 목록과 폴더 상태를 백그라운드에서 갱신합니다.

이 방식의 연결 풀과 이벤트 구독자는 프로세스 메모리에 있으므로 단일 Next.js 인스턴스에 적합합니다. 여러 인스턴스로 확장할 때는 다음 경계를 유지한 전용 worker로 분리해야 합니다.

1. 암호화된 세션 참조만 임대하고 브라우저 쿠키나 평문 자격증명은 전달하지 않습니다.
2. Dovecot의 사용자별·전체 연결 제한 안에서 IDLE 연결 수를 제한합니다.
3. 지수 backoff와 jitter로 재연결합니다.
4. 메일 본문이 아닌 mailbox delta만 Redis에 게시합니다.
5. 각 Next.js 인스턴스는 Redis 이벤트를 SSE로 fan-out하고 폴링 fallback을 둡니다.
