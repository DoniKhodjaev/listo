import { describe, expect, it } from 'vitest';
import { real, voiceFor } from '@/app/voices';

/** Список голосов: имя, язык и выбранный в системе */
const list = (rows: string[][], chosen = '') => rows.map(([name, lang]) => ({ name, lang, localService: true, default: name === chosen }));

describe('голоса', () => {
  it('в Linux остаются сами голоса, без подражаний, и из похожих берётся самый простой', () => {
    const linux = real(list([['Afrikaans', 'af'], ['Russian (Classic)', 'ru-CL'], ['Russian+Adam', 'ru'], ['Russian', 'ru']]));
    expect(linux.map((v) => v.name)).toEqual(['Afrikaans', 'Russian (Classic)', 'Russian']);
    expect(voiceFor(linux, 'ru')?.name).toBe('Russian');
    // Голоса для этого языка нет: прочитает хоть какой-нибудь
    expect(voiceFor(linux, 'fr')?.name).toBe('Afrikaans');
    expect(voiceFor([], 'ru')).toBeUndefined();
  });

  it('на Mac английский документ читает обычный голос, а не шуточный', () => {
    const mac = [['Milena', 'ru-RU'], ['Albert', 'en-US'], ['Bad News', 'en-US'], ['Daniel (English (United Kingdom))', 'en-GB'], ['Samantha', 'en-US']];
    expect(voiceFor(list(mac, 'Milena'), 'en')?.name).toBe('Daniel (English (United Kingdom))');
    expect(voiceFor(list(mac, 'Milena'), 'ru')?.name).toBe('Milena');
    // Человек сам выбрал такой голос в системе: спорить не о чем
    expect(voiceFor(list(mac, 'Albert'), 'en')?.name).toBe('Albert');
  });

  it('голос самого компьютера лучше того, что работает через интернет', () => {
    const windows = [...list([['Google US English', 'en-US']]).map((v) => ({ ...v, localService: false })), ...list([['Microsoft Zira', 'en-US']])];
    expect(voiceFor(windows, 'en')?.name).toBe('Microsoft Zira');
  });
});
