// Tabs change what is shown; Segmented changes how the same thing is shown. Neither is a button style.
export function Tabs({ items, value, onChange, label, end, className = "" }) {
  const active = items.find(item => item.value === value && !item.disabled) || items.find(item => !item.disabled);
  function navigate(event) {
    if (event.target.getAttribute("role") !== "tab" || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = [...event.currentTarget.querySelectorAll('button[role="tab"]:not(:disabled)')];
    const at = tabs.indexOf(event.target);
    const step = event.key === "ArrowLeft" ? -1 : 1;
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (at + step + tabs.length) % tabs.length;
    event.preventDefault(); event.stopPropagation();
    tabs[next].focus(); tabs[next].click();
  }
  return <div className={`ui-tabs ${className}`.trim()} role="tablist" aria-label={label} onKeyDown={navigate}>
    {items.map((item) => <button key={item.value} type="button" role="tab" aria-selected={value === item.value} tabIndex={item === active ? 0 : -1} disabled={item.disabled} title={item.title}
      onClick={() => (item.onSelect ? item.onSelect() : onChange?.(item.value))}>
      {item.label}{item.count !== undefined && item.count !== null && <span className="ui-tab-count">{item.count}</span>}
    </button>)}
    {end && <div className="ui-tabs-end">{end}</div>}
  </div>;
}

export function Segmented({ items, value, onChange, label, disabled, className = "" }) {
  return <div className={`ui-segmented ${className}`.trim()} role="group" aria-label={label}>
    {items.map(({ value: key, label: text, icon: Icon, title, ariaLabel, disabled: itemDisabled }) => <button key={key} type="button" aria-pressed={value === key} disabled={disabled || itemDisabled}
      title={title} aria-label={ariaLabel} onClick={() => onChange(key)}>{Icon && <Icon size={14} aria-hidden="true" />}{text && <span>{text}</span>}</button>)}
  </div>;
}
