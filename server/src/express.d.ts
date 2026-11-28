declare global {
  namespace Express {
    interface Request {
      /** Идентификатор зарегистрированного пользователя (после requireAuth). */
      userId: string;
      /** Пользователь, если cookie сессии валидна. */
      user?: import('./auth.js').User;
    }
  }
}

export {};
