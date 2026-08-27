/**
 * A cancel button in `MessageBubble` needs to abort the in-flight upload for a
 * still-sending media message, but the `AbortController` is created inside
 * `useChat`'s `sendMessage` — a different component/hook instance than the bubble
 * that renders the Cancel affordance. This tiny registry, keyed by the message's
 * `clientMessageId`, is the handoff between the two.
 */
const controllers = new Map<string, AbortController>();

export function registerSendController(
  clientMessageId: string,
  controller: AbortController,
) {
  controllers.set(clientMessageId, controller);
}

export function clearSendController(clientMessageId: string) {
  controllers.delete(clientMessageId);
}

export function cancelSend(clientMessageId: string): boolean {
  const controller = controllers.get(clientMessageId);
  if (!controller) return false;
  controller.abort();
  controllers.delete(clientMessageId);
  return true;
}
