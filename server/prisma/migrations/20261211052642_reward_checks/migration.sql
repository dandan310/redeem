-- 兜底约束：库存不为负、分值为正（业务上已用条件扣减保证）
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_stock_nonneg" CHECK ("stock" >= 0);
ALTER TABLE "rewards" ADD CONSTRAINT "rewards_cost_positive" CHECK ("cost" > 0);
ALTER TABLE "orders" ADD CONSTRAINT "orders_cost_positive" CHECK ("cost" > 0);
