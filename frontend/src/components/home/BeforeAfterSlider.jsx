import React, { useState, useRef, useCallback } from 'react';
import { Sparkles, MoveHorizontal } from 'lucide-react';
import { useAdminStore } from '../../admin/store/adminStore';

export const BeforeAfterSlider = () => {
  const { beforeAfterSettings } = useAdminStore();
  // Items and labels come from the Homepage CMS (GET /api/home)
  const examples = (beforeAfterSettings?.items || []).filter((item) => item.active !== false);
  const [activeTab, setActiveTab] = useState(0);
  const [sliderPosition, setSliderPosition] = useState(50); // percentage 0 to 100
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef(null);

  const safeTab = activeTab >= examples.length ? 0 : activeTab;
  const currentExample = examples[safeTab] || examples[0] || {};

  const handleMove = useCallback((clientX) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const percentage = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setSliderPosition(percentage);
  }, []);

  const handleTouchMove = (e) => {
    if (!isDragging) return;
    handleMove(e.touches[0].clientX);
  };

  const handleMouseMove = (e) => {
    if (!isDragging) return;
    handleMove(e.clientX);
  };

  const handleMouseDown = (e) => {
    setIsDragging(true);
    handleMove(e.clientX);
  };

  const handleTouchStart = (e) => {
    setIsDragging(true);
    handleMove(e.touches[0].clientX);
  };

  const handleEnd = () => {
    setIsDragging(false);
  };

  if (examples.length === 0) return null;

  return (
    <div className="w-full">
      {/* Surface Tabs */}
      <div className="flex flex-wrap items-center justify-center gap-2 mb-8">
        {examples.map((ex, idx) => (
          <button
            key={idx}
            onClick={() => {
              setActiveTab(idx);
              setSliderPosition(50);
            }}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 ${
              activeTab === idx
                ? 'bg-emerald-deep text-white shadow-md shadow-emerald-deep/20 scale-105'
                : 'bg-white text-muted hover:text-ink hover:bg-emerald-soft border border-emerald-soft'
            }`}
          >
            {ex.surface}
          </button>
        ))}
      </div>

      {/* Slider Viewport Container */}
      <div className="max-w-4xl mx-auto flex flex-col items-center">
        <div
          ref={containerRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleEnd}
          onMouseLeave={handleEnd}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleEnd}
          className="relative inline-block w-full sm:w-auto max-w-full rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl border-2 border-emerald-soft select-none cursor-ew-resize bg-ink"
        >
          {/* AFTER Image (Sets exact container size to match image aspect ratio — no sidebars, no crop) */}
          <img
            src={currentExample.after}
            alt={`${currentExample.surface} After KAPEE Clean`}
            className="block w-full sm:w-auto max-w-full max-h-[500px] sm:max-h-[560px] h-auto pointer-events-none"
          />

          {/* BEFORE Image (Clipped overlay) */}
          <div
            className="absolute inset-y-0 left-0 overflow-hidden pointer-events-none"
            style={{ width: `${sliderPosition}%` }}
          >
            <img
              src={currentExample.before}
              alt={`${currentExample.surface} Before KAPEE Clean`}
              className="block h-full max-w-none pointer-events-none object-contain"
              style={{
                width: containerRef.current ? `${containerRef.current.offsetWidth}px` : '100%',
                height: '100%'
              }}
            />
          </div>

          {/* Divider Handle Line */}
          <div
            className="absolute inset-y-0 w-1 bg-white shadow-2xl pointer-events-none"
            style={{ left: `${sliderPosition}%` }}
          >
            {/* Center Draggable Circle Badge */}
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-10 h-10 rounded-full bg-gold-gradient text-emerald-950 font-bold shadow-gold flex items-center justify-center border-2 border-white pointer-events-none">
              <MoveHorizontal className="w-5 h-5 animate-pulse" />
            </div>
          </div>

          {/* Bottom Caption Pill (overlay on sm+, placed below image on mobile so photo isn't covered) */}
          <div className="hidden sm:flex absolute bottom-4 inset-x-4 z-10 justify-center pointer-events-none">
            <div className="bg-ink/80 backdrop-blur-md px-4 py-2 rounded-xl text-white text-xs sm:text-sm text-center shadow-lg border border-white/10 max-w-lg">
              <span className="font-semibold text-gold-light">{currentExample.surface}:</span>{' '}
              {currentExample.description}
            </div>
          </div>
        </div>

        {/* Mobile Caption (below image so 320px view stays unobstructed) */}
        <div className="sm:hidden mt-3 w-full bg-ink text-white px-3.5 py-2.5 rounded-xl text-xs text-center shadow-sm">
          <span className="font-semibold text-gold-light">{currentExample.surface}:</span>{' '}
          {currentExample.description}
        </div>

        {/* Drag Hint */}
        {beforeAfterSettings?.dragHint && (
          <div className="flex items-center justify-center gap-2 text-xs text-muted font-medium mt-3">
            <MoveHorizontal className="w-4 h-4 text-emerald" />
            <span>{beforeAfterSettings.dragHint}</span>
          </div>
        )}
      </div>
    </div>
  );
};

export default BeforeAfterSlider;
