-- What a receipt does, as one text per call sequence. run.sh loads this and
-- records the answers before v40, then compares after it: they must not move.
CREATE FUNCTION public.t_state40() RETURNS TEXT LANGUAGE sql AS $$
  SELECT (SELECT string_agg(concat_ws(' ', right(company_id::text, 1), trans_num, doc_date = current_date, trans_type, warehouse, doc_line_num, item_code,
            in_qty, out_qty, amount, direction), ';' ORDER BY id) FROM inventory_transactions) || ' | ' ||
    (SELECT string_agg(concat_ws(' ', po_number, item_code, received_qty, status), ';' ORDER BY po_number, item_code) FROM purchase_order_lines) || ' | ' ||
    (SELECT string_agg(concat_ws(' ', po_number, status, actual_arrival = current_date), ';' ORDER BY po_number) FROM purchase_orders) $$;

-- Runs the calls as A's admin on a two-line order; each answer, then the state.
CREATE FUNCTION public.t_calls40(VARIADIC p_args TEXT[]) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE c TEXT; r TEXT := '';
BEGIN
  PERFORM t_reset39();
  UPDATE items SET moving_avg = 7 WHERE item_code = 'I1';
  INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id)
  VALUES ('P_a', 'I2', 'W1', 5, '00000000-0000-0000-0000-00000000000a');
  INSERT INTO inventory_transactions (company_id, trans_num, item_code)
  VALUES ('00000000-0000-0000-0000-00000000000a', 40, 'I1'), ('00000000-0000-0000-0000-00000000000b', 900, 'I1');
  FOREACH c IN ARRAY p_args LOOP
    BEGIN
      PERFORM t_run('a_admin', 'SELECT receive_po_line(' || c || ')'); r := r || 'ok,';
    EXCEPTION WHEN raise_exception THEN r := r || SQLERRM || ',';
    END;
  END LOOP;
  RETURN r || ' | ' || t_state40();
END $$;

CREATE VIEW public.t_behaviour40 AS
SELECT 1 AS n, t_calls40($$'P_a','I1','W1',4$$) AS got                                                        -- partial, moving average
UNION ALL SELECT 2, t_calls40($$'P_a','I1','W1',4,3$$)                                                        -- price given
UNION ALL SELECT 3, t_calls40($$'P_a','I2','W1',5$$)                                                          -- line complete, no average
UNION ALL SELECT 4, t_calls40($$'P_a','I1','W1',4$$, $$'P_a','I1','W1',6$$)                                   -- in two parts
UNION ALL SELECT 5, t_calls40($$'P_a','I1','W1',10$$, $$'P_a','I2','W1',5$$)                                  -- order arrives
UNION ALL SELECT 6, t_calls40($$'P_a','I1','W1',10.0001$$, $$'P_a','I1','W1',9$$, $$'P_a','I1','W1',2$$)      -- too much
UNION ALL SELECT 7, t_calls40($$'P_a','I1','W1',0$$, $$'P_a','I1','W1',-1$$, $$'P_a','I1','W1',NULL$$)        -- no quantity
UNION ALL SELECT 8, t_calls40($$'X','I1','W1',1$$, $$'P_a','I9','W1',1$$, $$'P_a','I1','W9',1$$, $$'P_b','I1','W1',1$$, $$'Q_a','I1','W1',1$$);
