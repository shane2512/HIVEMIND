import React from 'react';

// Heading whose words can be revealed one by one. The accessible name stays the unsplit text and the split words are hidden
// from assistive technology. Without JavaScript the words render normally.
export default function SplitHeading({ as: Tag = 'h2', text, className = '', delayed = false }) {
  const words = text.split(' ');
  return (
    <Tag className={`lp-split ${className}`} aria-label={text} data-split={delayed ? 'hero' : 'scroll'}>
      {words.map((word, i) => (
        <React.Fragment key={`${word}-${i}`}>
          <span className="lp-mask" aria-hidden="true">
            <span className="lp-word">{word}</span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </React.Fragment>
      ))}
    </Tag>
  );
}
