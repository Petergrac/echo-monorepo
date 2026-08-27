"use client";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Smile } from "lucide-react";
import EmojiPicker, { EmojiClickData, Theme } from "emoji-picker-react";

interface EmojiPickerButtonProps {
  onEmojiSelect?: (emoji: string) => void;
}

const PICKER_WIDTH = 300;
const PICKER_HEIGHT = 350;

const EmojiPickerButton = ({ onEmojiSelect }: EmojiPickerButtonProps) => {
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  //* Handle click outside to close picker
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(event.target as Node) &&
        !buttonRef.current?.contains(event.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };

    if (showEmojiPicker) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showEmojiPicker]);

  const handleEmojiClick = (emojiData: EmojiClickData) => {
    const emoji = emojiData.emoji;

    //* Call parent function to insert emoji
    if (onEmojiSelect) {
      onEmojiSelect(emoji);
    }

    //* Close the picker
    setShowEmojiPicker(false);
  };

  const toggleEmojiPicker = () => {
    if (!showEmojiPicker && buttonRef.current) {
      //* Rendered into a portal (below) so it can't be clipped by a scrollable
      //* ancestor (the message list) or sit under the fixed sidebar — position
      //* is computed from the button's actual viewport rect and clamped so it
      //* never overflows off-screen, instead of a CSS-relative `absolute left-0`
      //* that only ever looked right for buttons near the right edge.
      const rect = buttonRef.current.getBoundingClientRect();
      let left = rect.left;
      let top = rect.top - PICKER_HEIGHT - 8;
      if (left + PICKER_WIDTH > window.innerWidth) {
        left = window.innerWidth - PICKER_WIDTH - 8;
      }
      if (left < 8) left = 8;
      if (top < 8) {
        //* Not enough room above — drop it below the button instead.
        top = rect.bottom + 8;
      }
      setPosition({ top, left });
    }
    setShowEmojiPicker(!showEmojiPicker);
  };

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggleEmojiPicker}
        className="p-2 text-sky-500 hover:text-sky-600 hover:bg-sky-500/10 rounded-full transition-colors"
        title="Emoji"
      >
        <Smile size={20} />
      </button>

      {showEmojiPicker &&
        createPortal(
          <div
            ref={pickerRef}
            style={{ top: position.top, left: position.left }}
            className="fixed z-50 shadow-xl rounded-lg overflow-hidden"
          >
            <EmojiPicker
              theme={Theme.DARK}
              onEmojiClick={handleEmojiClick}
              width={PICKER_WIDTH}
              height={PICKER_HEIGHT}
              previewConfig={{ showPreview: false }}
              searchDisabled={false}
            />
          </div>,
          document.body,
        )}
    </div>
  );
};

export default EmojiPickerButton;
