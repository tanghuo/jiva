// The floating tool layer of a browsing surface (library, trash, canvas): title and search on top,
// page actions top-right, filters in one capsule at the bottom. It is a real layout layer inside
// the page column, so it follows the column's width when the Agent dock opens or the window
// narrows; nothing is positioned against the viewport.
// mode="sticky": the layer fills the visible main column so a short list still parks the capsule
// at the bottom; long pages keep the bars sticky while scrolling.
// mode="overlay": the content has its own fixed-height stage (canvas) and the bars float over it.
// mode="inline": put filters before the content, next to the search and page actions.
export default function FloatingLayer({ title, subtitle, search, actions, filters, filtersLabel = "筛选与视图", mode = "sticky", className = "", headerClassName = "", filtersClassName = "", children }) {
  const inline = mode === "inline";
  const filterBar = filters && <div className={inline ? "ui-float-inline-filters" : "ui-float-bottom"}>
    <div className={`ui-float-capsule ${filtersClassName}`.trim()} role={inline ? "group" : "toolbar"} aria-label={filtersLabel}>{filters}</div>
  </div>;
  return <div className={`ui-float-layer is-${mode} ${className}`.trim()}>
    <header className={`ui-float-top ${headerClassName}`.trim()}>
      <div className="ui-float-title">{title}{subtitle && <p className="page-header-sub">{subtitle}</p>}</div>
      <div className="ui-float-search">{search}</div>
      <div className="ui-float-actions page-header-actions">{actions}</div>
    </header>
    {inline && filterBar}
    <div className="ui-float-content">{children}</div>
    {!inline && filterBar}
  </div>;
}
