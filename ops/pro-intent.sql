-- Counts of events, not unique people or sales. An export means a browser download was initiated.
-- Exclude the 10 internal exports in the historical Dec 21, 06:44–06:49 UTC window.
WITH classified AS (
  SELECT name,
    CASE
      WHEN json_extract(props, '$.probe') = 1 OR
        (name = 'export' AND occurred_at >= '2026-12-21T06:44:00' AND occurred_at < '2026-12-21T06:50:00')
        THEN 'internal'
      WHEN json_extract(props, '$.audience') = 'sample' OR json_extract(props, '$.mode') = 'sample'
        THEN 'sample'
      WHEN json_extract(props, '$.audience') = 'pricing' THEN 'pricing'
      WHEN json_extract(props, '$.audience') = 'file' THEN 'file'
      ELSE 'unclassified'
    END AS audience,
    COALESCE(json_extract(props, '$.source'), json_extract(props, '$.kind'), '') AS placement,
    COALESCE(json_extract(props, '$.band'), '') AS band
  FROM shipsite_events
  WHERE shipsite_project_id = 'prj_3f73311c-626'
    AND name IN ('export','study_export','selection_size','free_second_batch','repeat_editor',
      'logo_preview','pro_offer_seen','pro_interest','pro_continue_free')
)
SELECT audience, name, placement, band, COUNT(*) AS events
FROM classified
GROUP BY audience, name, placement, band
ORDER BY audience, name, placement, band;
