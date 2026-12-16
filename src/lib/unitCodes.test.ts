import { expect, test } from 'vitest';
import { legacyUnitWarning, printedPriceCheck, quantitySignature } from './unitCodes';

const line = {rawName:'Овощи',docUnit:'кг',docQuantity:166,baseQuantity:166,lineTotal:16600};
test('в старых записях наличие поля цены не доказывает количество', () => {
  const recognized = {...line,unitPrice:166};
  const item = {...line,meta:{recognized}};
  expect(legacyUnitWarning(item,'image')).toContain('кодом');
  expect(legacyUnitWarning({...line,meta:{recognized:{...recognized,unitPrice:100}}},'pdf')).toBeUndefined();
  const reviewed = {...line,meta:{recognized,quantityCheck:quantitySignature(item)}};
  expect(legacyUnitWarning(reviewed,'image')).toBeUndefined();
  expect(legacyUnitWarning({...reviewed,lineTotal:19000},'image')).toContain('кодом');
  expect(legacyUnitWarning({...line,meta:{recognized:{...recognized,unitPrice:100,docUnit:'шт'}}},'image')).toContain('кодом');
});

test('код единицы может быть количеством, когда итог с НДС подтверждает арифметику', () => {
  const gross = {vat:'gross' as const,vatRate:22};
  const item = {...line,lineTotal:20252};
  const recognized = {...item,unitPrice:100,unitPriceBasis:'net' as const,priceTerms:gross};
  expect(legacyUnitWarning({...item, meta:{...gross,recognized}},'excel')).toBeUndefined();
  const net = {...recognized,lineTotal:16600,priceTerms:{vat:'net' as const,vatRate:22}};
  expect(legacyUnitWarning({...item,meta:{...gross,recognized:net}},'pdf')).toBeUndefined();
  expect(legacyUnitWarning({...item,meta:{...gross,vatRate:10,recognized:net}},'pdf')).toContain('кодом');
  expect(printedPriceCheck(166,122,16600,net.priceTerms,'gross').matches).toBe(true);
  expect(printedPriceCheck(166,100,16600,{vat:'gross'},'net').matches).toBe(false);
  expect(printedPriceCheck(166,0.01,1.97).matches).toBe(false);
  expect(printedPriceCheck(100,141.56,17270,gross,'net').matches).toBe(true);
  expect(printedPriceCheck(166,141.56,17270,gross,'net').matches).toBe(false);
  expect(printedPriceCheck(1000,135.02,164720,gross,'net').matches).toBe(true);
});
